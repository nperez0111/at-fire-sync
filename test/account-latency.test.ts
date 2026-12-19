import { expect, test } from 'vitest'
import { displayName, syncUsername } from '../src/account/handle.ts'
import { hash } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { Store } from '../src/core/store.ts'
import type { Service } from '../src/app/service.ts'
import { markChecked, recentlyChecked } from '../src/oauth/checks.ts'
import { now } from '../src/core/time.ts'
import { scope } from '../src/space/personal.ts'
import { browserCookie, rejectGrant, testApp } from './app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://sync.example.org'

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
    const app = testApp(db, origin, { oauth })
    const headers = { cookie: await browserCookie(db, did) }
    const home = await app.request('/', { headers })
    expect(home.headers.has('set-cookie')).toBe(false)
    expect(await home.text()).not.toContain(did)
    await started.wait
    expect(restores).toBe(1)
    check.release()
    await new Promise((resolve) => setImmediate(resolve))
    expect(recentlyChecked(db, did)).toBe(true)
    const dashboard = await app.request('/settings', { headers })
    const timing = dashboard.headers.get('server-timing')!
    for (const name of ['session', 'dashboard', 'data', 'render', 'total']) {
      expect(timing).toContain(name + ';dur=')
    }
    expect(timing).not.toContain('restore;')
    expect(await dashboard.text()).toContain('Synced data')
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
    const app = testApp(db, origin, { oauth })
    await app.request('/setup', { headers: { cookie: await browserCookie(db, did, 'warm') } })
    await started.wait
    expect(restores).toBe(1)
    markChecked(db, did)
    const requests = ['first', 'second'].map(async (sid) =>
      app.request('/settings', { headers: { cookie: await browserCookie(db, did, sid) } }),
    )
    await new Promise((resolve) => setImmediate(resolve))
    expect(restores).toBe(1)
    check.release()
    for (const response of await Promise.all(requests)) {
      expect(response.headers.has('set-cookie')).toBe(false)
      expect(response.headers.get('server-timing')).toContain('restore;dur=')
      expect(await response.text()).toContain('action="/login"')
    }
    expect(recentlyChecked(db, did)).toBe(false)
  } finally {
    await db.close()
  }
})

test('a stale sync check cannot suppress a new restore or survive revocation', async () => {
  const db = new Store(':memory:')
  try {
    await db.set('at:' + did, {})
    markChecked(db, did, now() - 300)
    expect(recentlyChecked(db, did)).toBe(false)
    let restores = 0
    const oauth = {
      async restore() {
        restores++
      },
    } as unknown as Service['oauth']
    const app = testApp(db, origin, { oauth })
    const headers = { cookie: await browserCookie(db, did) }
    await app.request('/settings', { headers })
    await app.request('/settings', { headers })
    expect(restores).toBe(1)
    await rejectGrant(db, did)
    expect(recentlyChecked(db, did)).toBe(false)
    expect(await (await app.request('/settings', { headers })).text()).toContain('action="/login"')
  } finally {
    await db.close()
  }
})

test('public pages, redirects and rejected storage requests expose only named timing metrics', async () => {
  const db = new Store(':memory:')
  try {
    const app = testApp(db, origin)
    for (const [path, status] of [
      ['/setup', 200],
      ['/connect_another_device', 303],
      ['/1.5/123/storage/foo/secret', 401],
    ] as const) {
      const response = await app.request(path)
      expect(response.status).toBe(status)
      const timing = response.headers.get('server-timing')!
      expect(timing).toMatch(/^(?:[a-z]+;dur=\d+\.\d{2}, )+total;dur=\d+\.\d{2}$/)
      expect(timing).toContain(status === 401 ? 'error;dur=' : 'handler;dur=')
    }
  } finally {
    await db.close()
  }
})

test('connect with an existing Space hint overlaps handle resolution and restore and reuses a late result', async () => {
  const db = new Store(':memory:')
  const check = gate()
  const handle = gate()
  let lookups = 0
  let restores = 0
  const oauth = {
    async restore() {
      restores++
      await check.wait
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
    const page = app.request('/connect', { headers })
    await new Promise((resolve) => setImmediate(resolve))
    expect(lookups).toBe(1)
    expect(restores).toBe(1)
    check.release()
    expect(await (await page).text()).toContain(`data-username="${did}"`)
    const profile = displayName({ db, oauth }, did)
    handle.release()
    expect(await profile).toBe('@alice.example.org')
    expect(await (await app.request('/connect', { headers })).text()).toContain('alice.example.org')
    expect(lookups).toBe(1)
    expect(restores).toBe(1)
  } finally {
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
      expect(lookups).toBe(1)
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
    const page = await app.request('/connect', { headers: { cookie } })
    expect(await page.text()).toContain('alice.example.org')
    expect(restores).toBe(1)
    expect(lookups).toBe(1)
    // The preflight absence is only valid for the immediate redirect.
    const reload = await app.request('/connect', { headers: { cookie } })
    expect(await reload.text()).toContain('data-linked="false"')
    expect(restores).toBe(2)
  } finally {
    await db.close()
  }
})
