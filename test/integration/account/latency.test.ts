import { expect, test, vi } from 'vitest'
import { syncUsername } from '../../../src/account/handle.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import type { Service } from '../../../src/app/service.ts'
import { markChecked } from '../../../src/oauth/checks.ts'
import { now } from '../../../src/core/time.ts'
import { scope } from '../../../src/space/personal.ts'
import { browserCookie, rejectGrant, testApp } from '../../support/app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://sync.example.org'

// Count session checks separately from the dashboard's Space metadata request.
const missingSpace: Service['getRemote'] = async () => async () => null

function gate() {
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  return { wait, release }
}

test('public navigation starts the session check without waiting or consuming dashboard state', async () => {
  const db = new Store(':memory:')
  const started = gate()
  const check = gate()
  let restores = 0
  const oauth = {
    async restore() {
      restores++
      started.release()
      await check.wait
    },
  } as unknown as Service['oauth']
  try {
    await db.set('at:' + did, {})
    const app = testApp(db, origin, { oauth, getRemote: missingSpace })
    const headers = { cookie: await browserCookie(db, did) }
    await db.set(keys.settingsNotice(hash('fixture')), { name: 'Laptop', disconnected: true })
    const home = await app.request('/', { headers })
    expect(home.headers.has('set-cookie')).toBe(false)
    expect(home.ok).toBe(true)
    await started.wait
    expect(restores).toBe(1)
    check.release()
    const dashboard = await app.request('/api/settings', { headers })
    expect(dashboard.headers.get('set-cookie')).toContain(headers.cookie)
    expect((await dashboard.json()).change).toMatchObject({ name: 'Laptop', disconnected: true })
    expect(restores).toBe(1)
  } finally {
    check.release()
    await db.close()
  }
})

test('parallel browsers wait for the same revocation check before renewing or rendering', async () => {
  const db = new Store(':memory:')
  const started = gate()
  const check = gate()
  let restores = 0
  const oauth = {
    async restore() {
      restores++
      started.release()
      await check.wait
      await rejectGrant(db, did)
      throw new Error('revoked')
    },
  } as unknown as Service['oauth']
  try {
    await db.set('at:' + did, {})
    const app = testApp(db, origin, { oauth, getRemote: missingSpace })
    await app.request('/setup', { headers: { cookie: await browserCookie(db, did, 'warm') } })
    await started.wait
    expect(restores).toBe(1)
    markChecked(db, did)
    const cookies = await Promise.all(['first', 'second'].map((sid) => browserCookie(db, did, sid)))
    const other = await browserCookie(db, 'did:plc:other', 'other')
    const dashboard = (cookie: string) => app.request('/api/settings', { headers: { cookie } })
    const requests = cookies.map(dashboard)
    // A different account can renew while both browsers await revocation.
    const first = await Promise.race([...requests, dashboard(other)])
    expect(first.headers.get('set-cookie')).toContain(other)
    check.release()
    for (const response of await Promise.all(requests)) {
      expect(response.headers.has('set-cookie')).toBe(false)
      expect(await response.json()).toEqual({ redirect: '/signin?returnTo=/settings' })
    }
    expect(restores).toBe(1)
  } finally {
    await db.close()
  }
})

test('a cold settings renewal times out before rendering, renewing or reading the Space', async () => {
  const db = new Store(':memory:')
  const started = gate()
  const check = gate()
  const oauth = {
    async restore() {
      started.release()
      await check.wait
      await rejectGrant(db, did)
      throw new Error('revoked')
    },
  } as unknown as Service['oauth']
  const getRemote = vi.fn(missingSpace)
  vi.useFakeTimers()
  try {
    await db.set(keys.at(did), {})
    const app = testApp(db, origin, { oauth, getRemote })
    const headers = { cookie: await browserCookie(db, did) }
    const requests = ['', '/account', '/clients'].map((suffix) =>
      app.request('/api/settings' + suffix, { headers }),
    )
    await started.wait
    await vi.advanceTimersByTimeAsync(6000)
    for (const response of await Promise.all(requests)) {
      expect(response.status).toBe(503)
      expect(response.headers.has('set-cookie')).toBe(false)
      expect(await response.text()).not.toContain(did)
    }
    check.release()
    const retry = await app.request('/api/settings', { headers })
    expect(await retry.json()).toEqual({ redirect: '/signin?returnTo=/settings' })
    expect(getRemote).not.toHaveBeenCalled()
  } finally {
    check.release()
    vi.useRealTimers()
    await db.close()
  }
})

test('cold renewal and settings metadata share the same six seconds', async () => {
  const db = new Store(':memory:')
  const started = gate()
  const check = gate()
  const reading = gate()
  const oauth = {
    async restore() {
      started.release()
      await check.wait
    },
  } as unknown as Service['oauth']
  vi.useFakeTimers()
  try {
    await db.set(keys.at(did), {})
    const app = testApp(db, origin, {
      oauth,
      getRemote: async () => async () => {
        reading.release()
        return new Promise(() => {})
      },
    })
    const headers = { cookie: await browserCookie(db, did) }
    const request = app.request('/api/settings/account', { headers })
    await started.wait
    await vi.advanceTimersByTimeAsync(5000)
    check.release()
    await reading.wait
    await vi.advanceTimersByTimeAsync(1000)
    const response = await request
    expect(response.headers.get('set-cookie')).toContain(headers.cookie)
    expect(await response.json()).toMatchObject({ did, status: {} })
  } finally {
    check.release()
    vi.useRealTimers()
    await db.close()
  }
})

test('a stale sync check cannot suppress a new restore or survive revocation', async () => {
  const db = new Store(':memory:')
  try {
    await db.set('at:' + did, {})
    markChecked(db, did, now() - 300)
    let restores = 0
    const oauth = {
      async restore() {
        restores++
      },
    } as unknown as Service['oauth']
    const app = testApp(db, origin, { oauth, getRemote: missingSpace })
    const headers = { cookie: await browserCookie(db, did) }
    for (let i = 0; i < 2; i++) {
      const response = await app.request('/api/settings', { headers })
      expect(response.headers.get('set-cookie')).toContain(headers.cookie)
    }
    expect(restores).toBe(1)
    await rejectGrant(db, did)
    const revoked = await app.request('/api/settings', { headers })
    expect(revoked.headers.has('set-cookie')).toBe(false)
    expect(await revoked.json()).toEqual({
      redirect: '/signin?returnTo=/settings',
    })
  } finally {
    await db.close()
  }
})

test('public APIs, redirects and rejected storage requests expose only named timing metrics', async () => {
  const db = new Store(':memory:')
  try {
    const app = testApp(db, origin)
    for (const [path, status] of [
      ['/api/signin', 200],
      ['/connect_another_device', 303],
      ['/1.5/123/storage/foo/secret', 401],
    ] as const) {
      const response = await app.request(path)
      expect(response.status).toBe(status)
      const timing = response.headers.get('server-timing')!
      expect(timing).not.toMatch(/secret|123\/storage/)
      const names = timing.split(',').map((metric) => metric.split(';')[0].trim())
      expect(names).toContain('total')
      expect(names).toContain(status === 401 ? 'error' : 'handler')
    }
  } finally {
    await db.close()
  }
})

test('connect falls back to the DID and reuses a late handle without repeated provider requests', async () => {
  const db = new Store(':memory:')
  const handle = gate()
  let lookups = 0
  let restores = 0
  const oauth = {
    async restore() {
      restores++
      throw new Error('offline')
    },
    identityResolver: {
      async resolve() {
        lookups++
        await handle.wait
        return { did, handle: 'alice.example.org' }
      },
    },
  } as unknown as Service['oauth']
  try {
    await db.set('at:' + did, {})
    await db.set('existing:' + did, true, 600)
    const app = testApp(db, origin, { oauth })
    const headers = { cookie: await browserCookie(db, did) }
    const username = async () =>
      (await (await app.request('/api/connect', { headers })).json()).username
    expect(await Promise.all([username(), username()])).toEqual([did, did])
    handle.release()
    expect(await username()).toBe('alice.example.org')
    expect(lookups).toBe(1)
    expect(restores).toBe(1)
  } finally {
    handle.release()
    await db.close()
  }
})

test('a mismatched identity is never displayed and does not trigger immediate retries', async () => {
  const db = new Store(':memory:')
  let lookups = 0
  const oauth = {
    identityResolver: {
      async resolve() {
        lookups++
        return { did: 'did:plc:other', handle: 'other.example.org' }
      },
    },
  } as unknown as Service['oauth']
  try {
    expect(await syncUsername({ db, oauth }, did)).toBe(did)
    expect(await syncUsername({ db, oauth }, did)).toBe(did)
    expect(lookups).toBe(1)
    expect(await db.get('display:' + did)).toBeUndefined()
  } finally {
    await db.close()
  }
})

test('fresh sign-in resolves a handle during preflight and skips a second restore on redirect', async () => {
  const db = new Store(':memory:')
  let restores = 0
  let lookups = 0
  const session = {
    did,
    async getTokenInfo() {
      return { scope }
    },
    fetchHandler() {
      return Response.json({ error: 'SpaceNotFound' }, { status: 400 })
    },
  }
  const oauth = {
    callback: async () => ({ session }),
    async restore() {
      restores++
      return session
    },
    identityResolver: {
      async resolve() {
        lookups++
        return { did, handle: 'alice.example.org' }
      },
    },
  } as unknown as Service['oauth']
  try {
    await db.set('state:fixture', { appState: 'flow' })
    await db.set(keys.loginFlow(hash('flow')), { started: Date.now() })
    await db.set('at:' + did, {})
    const app = testApp(db, origin, { oauth })
    const response = await app.request('/callback?state=fixture', {
      headers: { cookie: '__Host-flow=flow' },
    })
    expect(response.status).toBe(303)
    const cookie = response.headers.get('set-cookie')!.split(';')[0]
    const page = await app.request('/api/connect', { headers: { cookie } })
    expect((await page.json()).username).toBe('alice.example.org')
    expect(restores).toBe(1)
    expect(lookups).toBe(1)
    // The preflight absence is only valid for the immediate redirect.
    const reload = await app.request('/api/connect', { headers: { cookie } })
    expect((await reload.json()).linked).toBe(false)
    expect(restores).toBe(2)
  } finally {
    await db.close()
  }
})
