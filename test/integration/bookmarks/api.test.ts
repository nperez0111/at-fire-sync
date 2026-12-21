import { expect, test, vi } from 'vitest'
import * as logging from '../../../src/core/log.ts'
import { marker } from '../../support/generation.ts'
import { createSyncStorage } from '../../../packages/client/index.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'
import { counters, space } from '../../support/space.ts'

const path = '/api/bookmarks'

test('Zen edits require the matching library and reviewed Sync revision', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://sync.example.org'
    const did = 'did:plc:abcdefghijklmnopqrstuvwx'
    const keyId = '1700000000000-' + 'a'.repeat(22)
    const pds = space(did, keyId)
    const row = (id: string) => ({ id, modified: 1, payload: 'opaque-' + id })
    await pds.seed({
      modified: 1,
      collections: { ':spaces': { modified: 1, items: { ':a': row('a'), ':b': row('b') } } },
    })
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    const cookie = await browserCookie(db, did)
    const headers = {
      ...pageHeaders(origin, did, cookie),
      'x-sync-key-id': keyId,
      'x-sync-proof': hash('proof'),
      'content-type': 'application/json',
      'x-bookmark-library': 'zen',
    }
    const base = path + '/'
    const revision = async () =>
      (await app.request(base + 'info/collections', { headers })).headers.get('x-at-sync-revision')!
    const token = '?revision=' + (await revision())
    const spaces = 'storage/spaces'
    const zen = spaces + token
    const post = (path: string, ids: string[], extra = {}) =>
      app.request(base + path, {
        method: 'POST',
        headers: { ...headers, ...extra },
        body: JSON.stringify(ids.map((id) => ({ id, payload: 'encrypted-marker' }))),
      })
    expect((await post('zen' + token, ['a'])).status).toBe(404)
    expect((await post(spaces, ['a'])).ok).toBe(false)
    expect(
      (await post(spaces, ['a'], { 'x-space-revision': (await pds.verify()).revision })).ok,
    ).toBe(false)
    expect((await post(zen, ['a'], { origin: 'https://elsewhere.example' })).status).toBe(403)
    expect((await post(zen, ['a'], { 'x-account-binding': '' })).status).toBe(403)
    expect((await post(zen, ['a'], { 'x-bookmark-library': '1' })).status).toBe(403)
    expect((await post('storage/bookmarks' + token, ['menu'])).status).toBe(403)
    expect((await post('storage/crypto' + token, ['keys'])).ok).toBe(false)
    expect((await post(zen, ['layout'])).ok).toBe(false)
    expect((await post(zen, ['a', 'b', 'c', 'd'])).status).toBe(400)
    expect((await post(zen, ['missing'])).status).toBe(412)
    expect(pds.stats.writes).toBe(0)
    expect((await post(zen, ['a'])).status).toBe(200)
    expect((await post(zen, ['b'])).status).toBe(412)
    const items = (await pds.verify()).state.collections[':spaces'].items
    expect(items[':a'].payload).toBe('encrypted-marker')
    expect(items[':b']).toEqual(row('b'))
    expect((await post(spaces + '?revision=' + (await revision()), ['b'])).status).toBe(200)
  } finally {
    await db.close()
  }
})

test('bookmark page model redirects for missing sessions and foreign links; explorer routes are gone', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://sync.example.org'
    const app = testApp(db, origin)
    for (const old of ['/records/direct', '/settings/records', '/settings/records/storage/history'])
      expect((await app.request(old)).status).toBe(404)
    expect(await (await app.request(path + '?demo')).json()).toEqual({
      redirect: '/signin?returnTo=/bookmarks',
    })
    const did = 'did:plc:abcdefghijklmnopqrstuvwx'
    const cookie = await browserCookie(db, did)
    await createLink(
      db,
      did,
      'https://other.example',
      '1700000000000-' + 'a'.repeat(22),
      hash('proof'),
    )
    expect(await (await app.request(path, { headers: { cookie } })).json()).toEqual({
      redirect: '/settings',
    })
  } finally {
    await db.close()
  }
})

test('bookmark reads are scoped, revision-pinned and bound to the unlocked browser and Space', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://sync.example.org'
    const did = 'did:plc:abcdefghijklmnopqrstuvwx'
    const keyId = '1700000000000-' + 'a'.repeat(22)
    const proof = hash('proof')
    const stats = counters()
    const pds = space(did, keyId, stats)
    const row = (id: string) => ({ id, modified: 1, payload: 'opaque-' + id })
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': row('keys') } },
        ':bookmarks': { modified: 1, items: { ':a': row('a'), ':b': row('b') } },
        ':history': { modified: 1, items: { ':private': row('private') } },
      },
    })
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    const cookie = await browserCookie(db, did)
    const page = await app.request(path, { headers: { cookie } })
    expect(page.headers.get('cache-control')).toBe('no-store')
    const binding = pageHeaders(origin, did, cookie)['x-account-binding']
    expect(await page.json()).toEqual({
      did,
      binding,
      continuityBinding: binding,
      name: 'Your Firefox Sync',
    })
    const headers = {
      cookie,
      'x-account-binding': binding,
      'x-bookmark-library': '1',
      'x-sync-proof': proof,
      'x-sync-key-id': keyId,
    }
    for (const bad of [
      { cookie: '' },
      { 'x-account-binding': '' },
      { 'x-sync-proof': '' },
      { 'x-bookmark-library': 'other' },
    ]) {
      expect(
        (await app.request(path + '/info/collections', { headers: { ...headers, ...bad } })).status,
      ).toBe(403)
    }
    const unscoped = {
      cookie,
      'x-account-binding': binding,
      'x-sync-proof': proof,
      'x-sync-key-id': keyId,
    }
    const session = await app.request(path + '/session', { headers: unscoped })
    expect(session.status).toBe(204)
    expect(session.headers.has('set-cookie')).toBe(false)
    expect((await app.request(path + '/info/collections', { headers: unscoped })).status).toBe(403)
    for (const name of ['history', 'passwords', 'meta'])
      expect((await app.request(path + '/storage/' + name, { headers })).status).toBe(404)
    expect(stats.calls).toBe(0)
    const storage = createSyncStorage({
      did,
      keyId,
      request: (target, init) => app.request(path + target, { ...init, headers }),
    })
    const wrong = await app.request(path + '/info/collections', {
      headers: { ...headers, 'x-sync-proof': hash('wrong') },
    })
    expect(wrong.status).toBe(409)
    expect(await wrong.json()).toEqual({ code: 'recovery_key_mismatch' })
    const snapshot = await storage.open(keyId)
    expect([...snapshot.collections.keys()].sort()).toEqual(['bookmarks', 'crypto'])
    expect(await db.get(keys.link(did))).toBeUndefined()
    await createLink(db, did, origin, keyId, proof)
    expect(await (await app.request(path, { headers: { cookie } })).json()).toEqual({
      did,
      name: 'Your Firefox Sync',
      binding,
      continuityBinding: binding,
      keyId,
      trustBinding: expect.stringMatching(/^[\w-]{43}$/),
    })
    expect((await snapshot.getMany('crypto', ['keys'])).get('keys')).toEqual(row('keys'))
    await expect(snapshot.page('crypto', { limit: 1 })).rejects.toThrow()
    await expect(snapshot.getMany('crypto', ['keys', 'other'])).rejects.toThrow()
    await expect(snapshot.page('spaces', { limit: 1 })).rejects.toThrow(/403/)
    const first = await snapshot.page('bookmarks', { limit: 1 })
    expect(first.items).toEqual([row('b')])
    expect((await snapshot.page('bookmarks', { limit: 1, cursor: first.next })).items).toEqual([
      row('a'),
    ])
    const oversized = `${path}/storage/bookmarks?revision=${snapshot.revision}&limit=101`
    expect((await app.request(oversized, { headers })).status).toBe(400)
    expect(await db.get(keys.syncStatus(did))).toBeUndefined()
    await db.del(keys.browser(hash('fixture')))
    expect((await app.request(path + '/session', { headers })).status).toBe(403)
    await expect(snapshot.page('bookmarks', { limit: 1 })).rejects.toThrow(/403/)
    expect(stats.writes).toBe(0)
  } finally {
    await db.close()
  }
})

test('bookmark and inspector failures expose only validated, account-bound reasons', async () => {
  const db = new Store(':memory:')
  const logs = vi.spyOn(logging, 'log')
  try {
    const origin = 'https://sync.example.org'
    const did = 'did:plc:abcdefghijklmnopqrstuvwx'
    const kid = '1700000000000-' + 'a'.repeat(22)
    const proof = hash('proof')
    const pds = space(did, kid)
    const overrides = new Map<string, unknown>()
    const app = testApp(db, origin, {
      getRemote: async () => async (op, args) => {
        const key = String(args.rkey ?? op)
        return overrides.has(key) ? overrides.get(key) : pds.call(op, args)
      },
    })
    const headers = {
      ...pageHeaders(origin, did, await browserCookie(db, did)),
      'x-sync-key-id': kid,
      'x-sync-proof': proof,
    }
    const metadata = path + '/info/collections'
    const request = async (status: number, code?: string, extra = {}, path = metadata) => {
      logs.mockClear()
      const scope: Record<string, string> = path.startsWith('/api/inspector/')
        ? { 'x-inspector-collection': 'history' }
        : { 'x-bookmark-library': '1' }
      const response = await app.request(path, { headers: { ...headers, ...scope, ...extra } })
      expect(response.status).toBe(status)
      expect(response.headers.get('X-AT-Sync-Error')).toBe(code ?? null)
      expect(await response.json()).toEqual(code ? { code } : 0)
      expect(response.headers.get('cache-control')).toBe('no-store')
      if (status === 503) expect(response.headers.get('retry-after')).toBe('10')
      const events = logs.mock.calls.map(([event]) => event).filter((e) => 'reason' in e)
      expect(events).toEqual(
        code ? [expect.objectContaining({ event: 'request', reason: code })] : [],
      )
    }
    const inspector = (status: number, code?: string, extra = {}) =>
      request(status, code, extra, '/api/inspector/info/collections')
    await createLink(db, did, origin, kid, proof)
    await db.set(keys.resetPending(did), true)
    await inspector(403, undefined, { 'x-account-binding': '' })
    await inspector(403, 'reset_in_progress')
    await request(403, undefined, { cookie: '' })
    await request(403, undefined, { 'x-account-binding': '' })
    await request(400, undefined, { 'x-sync-proof': 'invalid' })
    await request(403, 'reset_in_progress')
    await db.del(keys.resetPending(did))
    const wrong = { 'x-sync-proof': hash('wrong') }
    await request(400, undefined, wrong, path + '/storage/bookmarks')
    await request(409, 'recovery_key_mismatch', wrong)
    expect(pds.stats.calls).toBe(0)
    overrides.set(pds.head, null)
    await request(503, 'missing_snapshot', { accept: 'text/html' })
    overrides.set(pds.head, { value: { format: 2 } })
    await request(409, 'unsupported_format')
    overrides.set('generation', { value: { digest: 'bad' } })
    await request(503)
    overrides.set('generation', { value: { ...marker(did, kid).value, prefix: '0'.repeat(64) } })
    await request(409, 'reset_in_progress')
    await inspector(409, 'reset_in_progress')
    overrides.set('generation', marker(did, kid, hash('different')))
    await request(409, 'recovery_key_mismatch')
    await inspector(409, 'recovery_key_mismatch')
    overrides.set('getSpace', { policy: {} })
    await request(403)
    overrides.set('generation', null)
    overrides.set('getSpace', null)
    await request(403, 'space_not_found')
    overrides.delete('getSpace')
    await request(409, 'missing_generation')
    await inspector(409, 'missing_generation')
    expect(pds.stats.writes).toBe(0)
  } finally {
    logs.mockRestore()
    await db.close()
  }
})
