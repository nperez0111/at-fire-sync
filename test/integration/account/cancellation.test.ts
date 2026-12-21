import { expect, test, vi } from 'vitest'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { browserCookie, testApp } from '../../support/app.ts'

const origin = 'https://sync.example.org'
const did = 'did:plc:cancel'
const browser = hash('fixture')

test.each([
  ['reset', '/reset'],
  ['delete', '/settings/delete'],
])(
  '%s cancellation requires the authenticated form and invalidates confirmation',
  async (action, path) => {
    const db = new Store(':memory:')
    try {
      const app = testApp(db, origin)
      const headers = { origin, cookie: await browserCookie(db, did) }
      await db.set(
        keys.resetAuth(browser),
        { did, binding: null, csrf: 'once', action, erase: true },
        300,
      )
      const page = async () => (await app.request('/api' + path, { headers })).json()
      const submit = (body: string, from = origin) =>
        app.request(path, {
          method: 'POST',
          headers: { ...headers, origin: from },
          body,
        })
      const { csrf, confirming } = await page()
      expect(confirming).toBe(true)
      const cancel = `csrf=${csrf}&cancel=yes&confirm=DELETE`
      expect((await submit(cancel, 'https://other.example.org')).status).toBe(403)
      expect((await submit('csrf=invalid&cancel=yes')).status).toBe(403)
      expect((await page()).confirming).toBe(true)
      const result = await submit(cancel)
      expect(result.status).toBe(303)
      expect(result.headers.get('location')).toBe('/settings')
      expect((await submit(`csrf=${csrf}&confirm=DELETE`)).status).toBe(403)
      expect((await submit(cancel)).status).toBe(403)
      expect(await page()).toMatchObject({ did, confirming: false, pending: false })
    } finally {
      await db.close()
    }
  },
)

test('unlinked recovery returns only its state and still rejects mismatched links', async () => {
  const db = new Store(':memory:')
  try {
    const app = testApp(db, origin)
    const headers = { cookie: await browserCookie(db, did) }
    const recovery = () => app.request('/api/settings/recovery', { headers })
    const response = await recovery()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ unlinked: true })
    await db.set(keys.existing(did), true)
    expect(await (await recovery()).json()).toEqual({ unlinked: true })
    await db.set(keys.link(did), { did, origin: 'https://other.example.org' })
    expect((await recovery()).status).toBe(403)
    await db.set(keys.link(did), { did: 'did:plc:other', origin })
    expect((await recovery()).status).toBe(403)
  } finally {
    await db.close()
  }
})

test('a failed device lookup preserves both notices for the next successful dashboard', async () => {
  const db = new Store(':memory:')
  try {
    const app = testApp(db, origin)
    const headers = { cookie: await browserCookie(db, did) }
    const dashboard = () => app.request('/api/settings', { headers })
    const change = { name: 'Laptop', disconnected: false }
    await db.set(keys.link(did), { did, origin, secret: 'fixture' })
    await db.set(keys.settingsNotice(browser), change)
    await db.set(keys.onboarding(browser), { did, session: 'desktop' })
    await db.set(keys.session('desktop'), { did })
    await db.set(keys.activity(keys.session('desktop')), 12345)
    vi.spyOn(db, 'scan').mockImplementationOnce(() => {
      throw new Error('device scan failed')
    })
    expect((await dashboard()).status).toBe(503)
    expect(await (await dashboard()).json()).toMatchObject({ welcome: true, change })
    const next = await (await dashboard()).json()
    expect(next.welcome).toBe(false)
    expect(next.change).toBeUndefined()
  } finally {
    await db.close()
  }
})
