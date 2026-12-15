import { expect, test, vi } from 'vitest'
import { desktopCode } from '../src/firefox/codes.ts'
import { sessionKeys } from '../src/core/crypto.ts'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { browserCookie, rejectGrant, testApp } from './app.ts'

const did = 'did:plc:dashboard'
const origin = 'https://sync.example.org'
const success = 1704067200
const status = {
  lastSuccess: success,
  bytes: 1536,
  collections: {
    tabs: { count: 1, bytes: 512, modified: success - 10 },
    bookmarks: { count: 42, bytes: 1024, modified: success - 1 },
  },
}

async function fixture() {
  const db = new Store(':memory:')
  const app = testApp(db, origin)
  const headers = { origin, cookie: await browserCookie(db, did) }
  await db.set('link:' + did, { did, origin, secret: 'private-secret' })
  return { db, app, headers }
}

test('active browsers renew until the provider removes their grant', async () => {
  const { db, app, headers } = await fixture()
  try {
    const key = 'browser:' + hash('fixture')
    await db.set(key, did, 60)
    const other = await browserCookie(db, 'did:plc:other', 'other')
    const page = await app.request('/settings', { headers })
    expect(page.headers.get('set-cookie')).toMatch(/Max-Age=31536000/i)
    const row = db.db.prepare('SELECT expires FROM kv WHERE k=?').get(key)
    expect(Number(row?.expires)).toBeGreaterThan(Date.now() / 1000 + 364 * 86400)
    await db.set('at:' + did, {})
    await rejectGrant(db, did)
    expect(await (await app.request('/settings', { headers })).text()).toContain('action="/login"')
    expect(await (await app.request('/settings', { headers: { cookie: other } })).text()).toContain(
      '/dashboard.css',
    )
  } finally {
    await db.close()
  }
})

test('settings scopes cached payload data to the signed-in account and ends only the browser session', async () => {
  const { db, app, headers } = await fixture()
  try {
    await db.set('sync-status:' + did, status)
    await db.set('sync-status:did:plc:other', {
      collections: { confidential: status.collections.tabs },
    })
    const response = await app.request('/settings', { headers })
    expect(response.headers.get('cache-control')).toBe('no-store')
    const html = await response.text()
    expect(html).toContain('/dashboard.css')
    expect(html).toContain('Last sync request succeeded')
    expect(html).toContain('1.5 KiB')
    expect(html).toContain('UTF-8')
    expect(html).toContain('<dd>43</dd>')
    expect(html).toContain('<td>42</td>')
    expect(html).toContain('2023-12-31T23:59:59.000Z')
    expect(html).not.toContain('Browser session expires')
    expect(html).not.toMatch(/confidential|private-secret/)
    const logout = await app.request('/settings/logout', { method: 'POST', headers })
    expect(logout.status).toBe(303)
    expect(await db.get('link:' + did)).toBeTruthy()
    const login = await (await app.request('/settings', { headers })).text()
    expect(login).toContain('action="/login"')
    expect(login).not.toContain('1.5 KiB')
  } finally {
    await db.close()
  }
})

test('diagnostics distinguish unknown usage, an empty snapshot and provider failures without raw errors', async () => {
  const { db, app, headers } = await fixture()
  const page = async () => (await app.request('/settings', { headers })).text()
  try {
    expect(await page()).toContain('Waiting for first sync')
    await db.set('sync-status:' + did, { lastSuccess: success, bytes: 0, collections: {} })
    expect(await page()).toContain('0 B')
    for (const [error, detail] of [
      ['quota', 'storage allowance'],
      ['authorization', 'Space access was denied'],
      ['size', 'upload was too large'],
      ['rate', 'slow down'],
      ['unavailable', 'Space was unavailable'],
      ['private-provider-message', 'Check your network'],
    ]) {
      await db.set('sync-status:' + did, { ...status, lastFailure: success + 60, error })
      const html = await page()
      expect(html).toContain('Last sync request failed')
      expect(html).toContain(detail)
      expect(html).toContain('1.5 KiB')
      expect(html).not.toContain('private-provider-message')
    }
  } finally {
    await db.close()
  }
})

test('disconnect is available before Firefox registers a device', async () => {
  const { db, app, headers } = await fixture()
  const { sessionToken } = await desktopCode(db, {
    did,
    binding: hash('private-secret'),
    challenge: 'challenge',
    jwe: 'encrypted',
  })
  const grant = hash(sessionKeys(sessionToken).id)
  const id = hash(grant).slice(0, 32)
  const other = 'session:other'
  await db.set('device-grant:' + did + ':' + 'b'.repeat(32), other)
  await db.set(other, { did, binding: hash('private-secret') })
  const reads = vi.spyOn(db, 'get')
  const html = await (await app.request('/settings', { headers })).text()
  expect(reads.mock.calls.filter(([key]) => key === 'session:' + grant)).toHaveLength(1)
  expect(reads.mock.calls.some(([key]) => key.startsWith('device-grant:'))).toBe(false)
  expect(html).toContain('Unregistered Firefox session')
  expect(html).not.toContain(grant)
  expect(html).toContain(id)
  reads.mockClear()
  const scan = vi.spyOn(db, 'scan')
  const response = await app.request('/settings/disconnect', {
    method: 'POST',
    headers,
    body: new URLSearchParams({ id }),
  })
  expect(response.status).toBe(303)
  expect(scan).not.toHaveBeenCalled()
  expect(reads).not.toHaveBeenCalledWith(other)
  expect(await db.get('session:' + grant)).toBeUndefined()
  await db.close()
})

test('clients sort by grant activity, ignore device metadata and keep rename separate from sync', async () => {
  const { db, app, headers } = await fixture()
  try {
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
    const previous = (await db.get('devices:' + did))[id].lastAccessTime
    await app.request('/settings/rename', {
      method: 'POST',
      headers,
      body: new URLSearchParams({ id, name: 'Laptop' }),
    })
    expect((await db.get('devices:' + did))[id].lastAccessTime).toBe(previous)
    await app.request('/settings/clients', { headers })
    const html = await (await app.request('/settings/clients', { headers })).text()
    expect(html).toContain('Authorized')
    expect(html.indexOf('<bdi>Phone</bdi>')).toBeLessThan(html.indexOf('<bdi>Laptop</bdi>'))
    expect(html).toContain('2024-01-01T00:01:00.000Z')
    expect(html).toContain('2024-01-01T00:00:00.000Z')
    expect(html).not.toContain('private-')
    await db.set('session:private-desktop', { did: 'did:plc:other' })
    const stale = await (await app.request('/settings/clients', { headers })).text()
    expect(stale).not.toContain('2024-01-01T00:00:00.000Z')
    expect(stale).toContain('Session inactive')
  } finally {
    await db.close()
  }
})
