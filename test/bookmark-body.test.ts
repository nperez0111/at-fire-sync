import { expect, test } from 'vitest'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { maxPayloadBytes } from '../src/space/snapshot.ts'
import { browserCookie, pageHeaders, testApp } from './app.ts'
import { space } from './space.ts'

test('only a bound bookmark POST accepts a large three-record move', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://sync.example.org'
    const did = 'did:plc:abcdefghijklmnopqrstuvwx'
    const keyId = '1700000000000-' + 'a'.repeat(22)
    const pds = space(did, keyId)
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    const headers = {
      ...pageHeaders(origin, did, await browserCookie(db, did)),
      'x-sync-key-id': keyId,
      'x-sync-proof': hash('proof'),
      'content-type': 'application/json',
    }
    const base = '/settings/records/'
    const info = await app.request(base + 'info/collections', { headers })
    const query = '?revision=' + info.headers.get('x-at-sync-revision')
    const bookmarks = 'storage/bookmarks'
    const records = ['moved_folder', 'toolbar', 'menu'].map((id, i) => ({
      id,
      payload: String(i).repeat(maxPayloadBytes),
    }))
    const body = JSON.stringify(records)
    const post = (path: string, data: string, extra = {}) =>
      app.request(base + path + query, {
        method: 'POST',
        headers: { ...headers, ...extra },
        body: data,
      })
    const oversized = ' '.repeat(1024 * 1024 + 1)
    for (const bad of [
      { cookie: '' },
      { origin: 'https://other.example' },
      { 'x-account-binding': '' },
    ])
      expect((await post(bookmarks, oversized, bad)).status).toBe(403)
    expect((await post(bookmarks, oversized)).status).toBe(413)
    expect((await post('zen', body)).status).toBe(413)
    expect((await post(bookmarks, body, { 'x-sync-proof': '' })).status).toBe(403)
    expect(pds.stats.writes).toBe(0)
    expect((await post(bookmarks, body)).status).toBe(200)
    const items = (await pds.verify()).state.collections[':bookmarks'].items
    for (const { id, payload } of records) expect(items[':' + id].payload).toBe(payload)
  } finally {
    await db.close()
  }
})
