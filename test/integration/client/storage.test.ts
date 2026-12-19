import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  createSyncStorage,
  SyncConflictError,
  type SyncRequest,
} from '../../../packages/client/storage.js'
import { sealed, type ConditionalBatch, type Snapshot } from '../../../packages/client/types.js'
import { random } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { testApp, testDevice } from '../../support/app.ts'
import { hawkAuthorization } from '../../support/hawk.ts'
import { space } from '../../support/space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const keyId = '1700000000000-' + random().slice(0, 22)

test('expiry cannot shift offsets under a pinned head', async () => {
  const pds = space(did, keyId)
  await pds.seed({
    modified: 1,
    collections: {
      ':tabs': { modified: 1, items: { ':a': { id: 'a', payload: 'a', modified: 1, expires: 3 } } },
    },
  })
  const read = (pinnedAt: number) =>
    pds.load({ collection: 'tabs', time: 4, pinnedAt, readOnly: true })
  await assert.rejects(read(2), { status: 412 })
  assert.equal((await read(3)).summary.collections.tabs.count, 0)
})

function changes({ revision }: Snapshot): ConditionalBatch {
  return {
    [sealed]: true,
    did,
    keyId,
    ifRevision: revision,
    collection: 'bookmarks',
    targetId: 'new',
    records: [
      { id: 'new', payload: 'child' },
      { id: 'parent', payload: 'updated' },
    ],
  }
}

test('signed Sync requests pin all collections, including crypto, through publication', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const issue = await testDevice(db, origin, did, keyId)
    const pds = space(did, keyId)
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    await pds.seed({
      modified: 10,
      collections: {
        ':crypto': { modified: 10, items: { ':keys': { id: 'keys', payload: 'k', modified: 10 } } },
        ':bookmarks': {
          modified: 9,
          items: {
            ':parent': { id: 'parent', payload: 'old', modified: 9, sortindex: 5 },
            ':a,b': { id: 'a,b', payload: 'comma', modified: 9 },
            ':gone': { id: 'gone', payload: 'expired', modified: 8, expires: 9 },
          },
        },
      },
    })
    const request: SyncRequest = async (suffix, init) => {
      const token = await issue()
      const path = `/1.5/${token.uid}${suffix}`
      const headers = new Headers(init.headers)
      headers.set('authorization', hawkAuthorization(token, init.method!, path))
      return app.request(path, { ...init, headers })
    }
    const storage = createSyncStorage({ did, keyId, request })
    const first = await storage.open(keyId)
    assert.equal((await first.getMany('crypto', ['keys'])).get('keys')?.payload, 'k')
    const page = await first.page('bookmarks', { limit: 1 })
    assert.equal(page.items[0].id, 'parent')
    assert.ok(page.next)
    const tail = await first.page('bookmarks', { cursor: page.next })
    assert.deepEqual(
      tail.items.map((row) => row.id),
      ['a,b'],
    )
    assert.equal(tail.next, undefined)
    const rows = await first.getMany('bookmarks', ['a,b', 'gone', 'missing', 'a,b'])
    assert.deepEqual([...rows.values()], tail.items)
    assert.deepEqual(await first.commit(changes(first)), { status: 'committed', id: 'new' })
    await assert.rejects(first.getMany('crypto', ['keys']), SyncConflictError)
    await assert.rejects(first.page('bookmarks', { cursor: page.next }), SyncConflictError)
    assert.deepEqual(await first.commit(changes(first)), { status: 'conflict' })

    const current = await storage.open(keyId)
    const saved = await current.getMany('bookmarks', ['new', 'parent'])
    assert.equal(saved.get('new')?.payload, 'child')
    assert.equal(saved.get('parent')?.payload, 'updated')
    assert.equal(saved.get('parent')?.sortindex, 5)
    assert.equal(saved.get('new')?.modified, saved.get('parent')?.modified)

    // A regular Sync POST could accept the first row and reject the second.
    const partial = await request(
      `/storage/bookmarks?revision=${encodeURIComponent(current.revision)}`,
      {
        method: 'POST',
        body: JSON.stringify([
          { id: 'new', payload: 'wrong' },
          { id: 'parent', payload: 42 },
        ]),
      },
    )
    assert.equal(partial.status, 400)
    assert.equal((await current.getMany('bookmarks', ['new'])).get('new')?.payload, 'child')

    // Rotate only crypto. A collection-only check would miss this.
    const rotate = await request('/storage/crypto/keys', {
      method: 'PUT',
      body: JSON.stringify({ payload: 'rotated' }),
    })
    assert.equal(rotate.status, 200)
    assert.deepEqual(await current.commit(changes(current)), { status: 'conflict' })
    await assert.rejects(current.page('bookmarks'), SyncConflictError)
  } finally {
    await db.close()
  }
})

const revision = 'opaque+/='
function mock(dispatch: (url: URL, init: RequestInit) => Response) {
  return createSyncStorage({
    did,
    keyId,
    async request(path, init) {
      if (path === '/info/collections')
        return Response.json({}, { headers: { 'X-AT-Sync-Revision': revision } })
      const url = new URL(path, 'https://example.org')
      assert.equal(url.searchParams.get('revision'), revision)
      return dispatch(url, init)
    },
  })
}

test('short pages use the server offset and cursors stay local to their snapshot', async () => {
  const offsets: (string | null)[] = []
  const storage = mock(({ searchParams }) => {
    offsets.push(searchParams.get('offset'))
    assert.equal(searchParams.get('sort'), 'newest')
    return Response.json([{ id: 'x', payload: 'p', modified: 1 }], {
      headers: { 'X-Weave-Next-Offset': offsets.length === 1 ? '17' : '18' },
    })
  })
  const snapshot = await storage.open(keyId)
  const { next: cursor } = await snapshot.page('history', { limit: 10 })
  await assert.rejects(snapshot.page('tabs', { cursor }))
  await assert.rejects((await storage.open(keyId)).page('history', { cursor }))
  await assert.rejects(snapshot.page('history', { cursor: cursor + 'junk' }))
  await snapshot.page('history', { cursor })
  assert.deepEqual(offsets, [null, '17'])
})

test('filtered cursors require the same exclusive modification time', async () => {
  let requests = 0
  const snapshot = await mock(({ searchParams }) => {
    requests++
    assert.equal(searchParams.get('newer'), '12.25')
    return Response.json([], { headers: { 'X-Weave-Next-Offset': '1' } })
  }).open(keyId)
  const { next: cursor } = await snapshot.page('history', { after: 12.25 })
  for (const after of [undefined, 12, 0])
    await assert.rejects(snapshot.page('history', { after, cursor }))
  for (const after of [-1, NaN, Infinity]) await assert.rejects(snapshot.page('history', { after }))
  assert.equal(requests, 1)
})

test('getMany deduplicates before chunking and stops on abort', async () => {
  const groups: string[][] = []
  const controller = new AbortController()
  const snapshot = await mock(({ searchParams }, { signal }) => {
    groups.push(searchParams.get('ids')!.split(','))
    if (signal === controller.signal) controller.abort()
    return Response.json([])
  }).open(keyId)
  const ids = Array.from({ length: 101 }, (_, i) => String(i))
  await snapshot.getMany('history', [...ids, ...ids])
  assert.deepEqual(groups, [ids.slice(0, 100), ['100']])
  await assert.rejects(snapshot.getMany('history', ids, { signal: controller.signal }), {
    name: 'AbortError',
  })
  assert.equal(groups.length, 3)
})

test('rejects invalid and non-increasing server continuations', async () => {
  let next = '5'
  const snapshot = await mock(() =>
    Response.json([], { headers: { 'X-Weave-Next-Offset': next } }),
  ).open(keyId)
  const { next: cursor } = await snapshot.page('history')
  for (next of ['0', '4', '5', '7.5', 'NaN', '1e2', '9007199254740992'])
    await assert.rejects(snapshot.page('history', { cursor }))
})

test('missing revision, wrong key and mismatched account fail closed', async () => {
  const legacy = createSyncStorage({ did, keyId, request: async () => Response.json({}) })
  await assert.rejects(legacy.open(keyId), /revision/)
  await assert.rejects(legacy.open('wrong'), /key ID/)
  let calls = 0
  const snapshot = await mock(() => {
    calls++
    return new Response(null, { status: 403 })
  }).open(keyId)
  const batch = changes(snapshot)
  assert.deepEqual(await snapshot.commit({ ...batch, did: 'other' }), { status: 'conflict' })
  await assert.rejects(snapshot.commit(batch), /403/)
  assert.equal(calls, 1)
})

test('one pinned POST, ambiguous publication is unknown and never retried', async () => {
  for (const response of [
    undefined,
    new Response(null, { status: 503 }),
    new Response('truncated'),
    Response.json({ modified: 8, success: ['new'], failed: { parent: 'invalid bso' } }),
    Response.json({ modified: 8, success: ['new', 'new'], failed: {} }),
    Response.json({ modified: 8, success: ['new', 'other'], failed: {} }),
  ]) {
    const posts: string[] = []
    const snapshot = await mock((url, init) => {
      posts.push(`${init.method} ${url.pathname}${url.search}`)
      if (!response) throw new Error('disconnected')
      return response
    }).open(keyId)
    assert.deepEqual(await snapshot.commit(changes(snapshot)), { status: 'unknown' })
    assert.deepEqual(posts, [`POST /storage/bookmarks?revision=${encodeURIComponent(revision)}`])
  }
})
