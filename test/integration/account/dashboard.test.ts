import { expect, test } from 'vitest'
import { desktopCode } from '../../../src/firefox/codes.ts'
import { hash, sessionKeys } from '../../../src/core/crypto.ts'
import { browserCookie, rejectGrant, testApp } from '../../support/app.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { space } from '../../support/space.ts'
import { did, kid, origin, signedIn } from './fixtures.ts'

const success = 1704067200
const status = {
  lastSuccess: success,
  bytes: 1536,
  collections: {
    tabs: { count: 1, bytes: 512, modified: success - 10 },
    bookmarks: { count: 1, bytes: 1024, modified: success - 1 },
  },
}

async function fixture(withSpace = false) {
  const { db, headers: browser } = await signedIn()
  const remote = space(did, kid)
  const app = testApp(db, origin, { getRemote: async () => remote.call })
  const headers = { origin, ...browser }
  if (withSpace) await createLink(db, did, origin, kid, hash('proof'))
  else await db.set('link:' + did, { did, origin, secret: 'private-secret' })
  const populate = () =>
    remote.seed({
      modified: success,
      collections: Object.fromEntries(
        Object.entries(status.collections).map(([name, { bytes, modified }]) => [
          ':' + name,
          { modified, items: { ':a': { id: 'a', payload: 'x'.repeat(bytes), modified } } },
        ]),
      ),
    })
  const page = async (auth: { cookie: string } = headers) =>
    (await app.request('/api/settings', { headers: auth })).json()
  return { db, app, headers, remote, populate, page }
}

test('active browsers renew until the provider removes their grant', async () => {
  const { db, app, headers, page } = await fixture()
  const key = 'browser:' + hash('fixture')
  await db.set(key, did, 60)
  const other = await browserCookie(db, 'did:plc:other', 'other')
  const response = await app.request('/api/settings', { headers })
  expect(response.headers.get('set-cookie')).toMatch(/Max-Age=31536000/i)
  expect(await db.earliestExpiry(key, key)).toBeGreaterThan(Date.now() / 1000 + 364 * 86400)
  await db.set('at:' + did, {})
  await rejectGrant(db, did)
  expect(await page()).toEqual({ redirect: '/signin?returnTo=/settings' })
  expect(await page({ cookie: other })).toMatchObject({ did: 'did:plc:other', linked: false })
})

test('settings scopes Space totals to the signed-in account and ends only the browser session', async () => {
  const { db, app, headers, populate, page } = await fixture(true)
  await populate()
  await db.set('sync-status:' + did, { lastSuccess: success })
  await db.set('sync-status:did:plc:other', {
    collections: { confidential: status.collections.tabs },
  })
  const response = await app.request('/api/settings', { headers })
  expect(response.headers.get('cache-control')).toBe('no-store')
  const model = await response.json()
  expect(model).toMatchObject({ did, linked: true })
  expect(model.status).toEqual(status)
  expect(JSON.stringify(model)).not.toMatch(/confidential|private-secret/)
  const logout = await app.request('/settings/logout', { method: 'POST', headers })
  expect(logout.status).toBe(303)
  expect(await db.get('link:' + did)).toBeTruthy()
  expect(await page()).toEqual({ redirect: '/signin?returnTo=/settings' })
})

test('diagnostics distinguish unknown usage, an empty snapshot and provider failures without raw errors', async () => {
  const { db, remote, populate, page } = await fixture(true)
  const head = remote.records.get(remote.head)
  remote.records.delete(remote.head)
  expect((await page()).status.bytes).toBeUndefined()
  remote.records.set(remote.head, head)
  const empty = { lastSuccess: success, bytes: 0, collections: {} }
  await db.set('sync-status:' + did, empty)
  expect((await page()).status).toEqual(empty)
  await populate()
  for (const error of [
    'quota',
    'authorization',
    'size',
    'rate',
    'unavailable',
    'private-provider-message',
  ]) {
    const failure = { ...status, lastFailure: success + 60, error }
    await db.set('sync-status:' + did, failure)
    const model = await page()
    expect(model.status).toMatchObject({
      lastFailure: success + 60,
      bytes: status.bytes,
      error: error === 'private-provider-message' ? 'unknown' : error,
    })
    expect(JSON.stringify(model)).not.toContain('private-provider-message')
  }
})

test('disconnect is available before Firefox registers a device', async () => {
  const { db, app, headers, page } = await fixture()
  const issue = async () => {
    const { sessionToken } = await desktopCode(db, {
      did,
      binding: hash('private-secret'),
      challenge: 'challenge',
      jwe: 'encrypted',
    })
    return sessionKeys(sessionToken).id
  }
  const status = async (token: string) =>
    (
      await app.request('/v1/session/status', {
        headers: { authorization: 'Bearer fxs_' + token },
      })
    ).status
  const first = await issue()
  expect(await status(first)).toBe(200)
  const model = await page()
  const [device] = model.devices
  expect(device).toMatchObject({ pending: true, authorized: true })
  const serialized = JSON.stringify(model)
  for (const secret of [first, hash(first), 'private-secret'])
    expect(serialized).not.toContain(secret)
  const other = await issue()
  const response = await app.request('/settings/disconnect', {
    method: 'POST',
    headers,
    body: new URLSearchParams({ id: device.id }),
  })
  expect(response.status).toBe(303)
  expect(await status(first)).toBe(401)
  expect(await status(other)).toBe(200)
})

test('clients sort by grant activity, ignore device metadata and keep rename separate from sync', async () => {
  const { db, app, headers } = await fixture()
  const id = 'a'.repeat(32)
  const phone = 'b'.repeat(32)
  await db.set('devices:' + did, {
    [id]: { name: 'Desktop', lastAccessTime: Date.now(), activity: success + 500 },
    [phone]: { name: 'Phone', type: 'mobile', pushAuthKey: 'private-push' },
  })
  for (const [device, key, time] of [
    [id, 'session:private-desktop', success],
    [phone, 'mobile-refresh:private-phone', success + 60],
  ] as const) {
    await db.set('device-grant:' + did + ':' + device, key)
    await db.set(key, { did, binding: hash('private-secret') })
    await db.set('activity:' + key, time)
  }
  await app.request('/settings/rename', {
    method: 'POST',
    headers,
    body: new URLSearchParams({ id, name: 'Laptop' }),
  })
  const clients = async () => (await app.request('/api/settings/clients', { headers })).json()
  expect((await clients()).change).toEqual({ name: 'Laptop', disconnected: false })
  const model = await clients()
  expect(model.change).toBeUndefined()
  expect(model.devices).toMatchObject([
    { id: phone, name: 'Phone', activity: success + 60, authorized: true },
    { id, name: 'Laptop', activity: success, authorized: true },
  ])
  expect(JSON.stringify(model)).not.toContain('private-')
  await db.set('session:private-desktop', { did: 'did:plc:other' })
  const stale = (await clients()).devices[1]
  expect(stale).toMatchObject({ id, authorized: false })
  expect(stale.activity).toBeUndefined()
})
