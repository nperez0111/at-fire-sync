import assert from 'node:assert/strict'
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import { test } from 'vitest'
import {
  createClient,
  createSyncStorage,
  createTokenStorage,
  importRecoveryKey,
  SyncConflictError,
  type SyncStorageOptions,
} from '../../../packages/client/index.ts'
import { handoff } from '../../../src/client/bookmark-links.ts'
import { addBookmark } from '../../../src/client/bookmark-add.ts'
import { bookmarkSource, openBookmarkSnapshot } from '../../../src/client/bookmark-source.ts'
import { zenSource, zenChanges } from '../../../src/client/zen-source.ts'
import { hash } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { browserCookie, pageHeaders, testApp, testDevice } from '../../support/app.ts'
import { space } from '../../support/space.ts'
import {
  sealed,
  type Client,
  type WriteResult,
  type ConditionalBatch,
  type Storage,
  type StoredRecord,
} from '../../../packages/client/types.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const root = randomBytes(64)
const recoveryKey = '1700000000000-' + root.toString('base64url')
const keyId =
  '1700000000000-' +
  createHash('sha256').update(root).digest().subarray(0, 16).toString('base64url')
const fallback = randomBytes(64)
const bookmarks = randomBytes(64)

function pair(key: Buffer) {
  return [key.subarray(0, 32).toString('base64'), key.subarray(32).toString('base64')]
}

// Generate Firefox Sync records independently of the SDK's Web Crypto implementation.
function record(
  key: Buffer,
  value: { id: string; [field: string]: unknown },
  modified = 1,
): StoredRecord {
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]).toString(
    'base64',
  )
  const hmac = createHmac('sha256', key.subarray(32)).update(ciphertext).digest('hex')
  return {
    id: value.id,
    modified,
    payload: JSON.stringify({ ciphertext, IV: iv.toString('base64'), hmac }),
  }
}

const keys = record(root, {
  id: 'keys',
  default: pair(fallback),
  collections: { bookmarks: pair(bookmarks) },
})
const url = 'https://example.org/'
const folder = {
  id: 'toolbar',
  type: 'folder',
  title: 'Toolbar',
  children: ['example_link'],
  extra: 42,
}
const link = {
  id: 'example_link',
  type: 'bookmark',
  parentid: folder.id,
  title: '星',
  bmkUri: url,
  tags: ['keep'],
}

async function library(db: Store, origin: string, pds: ReturnType<typeof space>) {
  const app = testApp(db, origin, { getRemote: async () => pds.call })
  const cookie = await browserCookie(db, did)
  const headers = {
    ...pageHeaders(origin, did, cookie),
    'x-sync-key-id': keyId,
    'x-sync-proof': hash('proof'),
  }
  return (scope: '1' | 'zen'): SyncStorageOptions => ({
    did,
    keyId,
    request: (path, init) =>
      app.request('/api/bookmarks' + path, {
        ...init,
        headers: { ...init.headers, ...headers, 'x-bookmark-library': scope },
      }),
  })
}

test('bookmark handoffs preserve a single URL and reject executable or credential-bearing links', () => {
  const target = 'https://example.net/星?q=a+b&url=two#section'
  for (const [service, prefix] of [
    ['Kipclip', 'https://kipclip.com/save?url='],
    ['Semble', 'https://semble.so/url?id='],
    ['Bluesky', 'https://bsky.app/intent/compose?text='],
  ] as const) {
    assert.equal(handoff(service, target), prefix + encodeURIComponent(target))
    assert.throws(() => handoff(service, 'javascript:alert(1)'))
    assert.throws(() => handoff(service, 'https://user:secret@example.com'))
  }
})

test('Zen pin, move and close preserve encrypted parent order and reject stale edits', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const pds = space(did, keyId)
    const work = {
      id: 'work',
      kind: 'space',
      data: {
        uuid: 'work',
        name: 'Work',
        children: ['folder'],
        theme: { gradient: true },
        containerGuid: 'builtin-2',
      },
    }
    const dir = {
      id: 'folder',
      kind: 'folder',
      data: { workspaceUuid: 'work', folderId: 'folder', children: [] },
    }
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':spaces': {
          modified: 1,
          items: { ':work': record(fallback, work), ':folder': record(fallback, dir) },
        },
      },
    })
    const options = await library(db, origin, pds)
    const recovery = await importRecoveryKey(recoveryKey)
    const signal = new AbortController().signal
    const load = bookmarkSource(
      () => openBookmarkSnapshot(options('1'), recovery, signal),
      signal,
      () => {},
    )
    assert.equal((await load()).hasZen, true)
    const open = zenSource(options('zen'), recovery, signal)
    const progress: number[][] = []
    const first = await open((loaded, total) => progress.push([loaded, total ?? -1]))
    assert.deepEqual(progress.at(-1), [2, 2])
    const batch = zenChanges(first.records, {
      type: 'add',
      parent: 'work',
      title: 'Private link',
      url,
    })
    const id = batch[0].id
    assert.equal((await first.save(batch)).status, 'committed')
    assert.equal((await first.save(batch)).status, 'conflict')
    assert.doesNotMatch(JSON.stringify((await pds.verify()).state), /Private link/)
    const pinned = await open()
    assert.deepEqual(
      pinned.spaces[0].entries.map((x) => x.id),
      ['folder', id],
    )
    assert.deepEqual(pinned.records.get(id), {
      id,
      kind: 'tab',
      data: {
        tabId: id,
        title: 'Private link',
        url,
        workspaceUuid: 'work',
        containerGuid: 'builtin-2',
        folderId: null,
        pinned: true,
        essential: false,
        icon: null,
        staticLabel: null,
        hasStaticIcon: false,
        defaultContainer: false,
      },
    })
    assert.equal(
      (await pinned.save(zenChanges(pinned.records, { type: 'move', id, parent: 'folder' })))
        .status,
      'committed',
    )
    const moved = await open()
    assert.deepEqual(moved.records.get('work'), work)
    assert.equal(moved.spaces[0].entries[0].entries[0].url, url)
    assert.equal(
      (await moved.save(zenChanges(moved.records, { type: 'close', id }))).status,
      'committed',
    )
    const closed = await open()
    assert.deepEqual(closed.records.get(id), { id, deleted: true })
    assert.deepEqual(closed.records.get('folder'), dir)
  } finally {
    await db.close()
  }
})

test('bookmark edits survive unrelated writes and reject stale trees or rotated keys', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const pds = space(did, keyId)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': {
          modified: 1,
          items: {
            ':toolbar': record(bookmarks, folder),
            ':example_link': record(bookmarks, link),
          },
        },
      },
    })
    const options = await library(db, origin, pds)
    const transport = options('1')
    const storage = createSyncStorage(transport)
    const open = async () => (await createClient({ storage, recoveryKey })).bookmarks
    const first = await open()
    assert.equal((await first.page()).items.length, 2)
    // A background tab sync must not invalidate an open bookmark editor.
    const tabs = await pds.load({ collection: 'tabs', ids: ['device'] })
    await tabs.commit(2, new Map([['device', record(fallback, { id: 'device' }, 2)]]))
    const created = await first.createFolder({ title: 'Trips', parentId: 'toolbar' })
    assert.equal(created.status, 'committed')
    assert.equal((await first.delete(link.id)).status, 'conflict')
    assert.equal((await (await open()).move(link.id, { parentId: created.id })).status, 'committed')
    const after = await open()
    assert.deepEqual((await after.get(created.id))?.value, {
      kind: 'folder',
      title: 'Trips',
      parentId: 'toolbar',
      children: [link.id],
    })
    assert.equal((await after.delete(link.id)).status, 'committed')
    assert.equal((await (await open()).get(link.id))?.value.kind, 'deleted')
    // The viewer still has the snapshot from before another client deleted a link.
    const added = await addBookmark(after, open, { title: 'Packing', url, parentId: created.id })
    assert.equal(added.status, 'committed')
    const latest = await open()
    const trips = (await latest.get(created.id))?.value
    assert.ok(trips?.kind === 'folder')
    assert.deepEqual(trips.children, [added.id])
    assert.equal((await latest.get(added.id))?.value.kind, 'bookmark')

    const lostReceipt = createSyncStorage({
      ...transport,
      async request(path, init) {
        const response = await transport.request(path, init)
        if (init.method === 'POST') throw new Error('Disconnected after publication')
        return response
      },
    })
    const disconnected = await createClient({ storage: lostReceipt, recoveryKey })
    const uncertain = await addBookmark(disconnected.bookmarks, open, {
      title: 'Map',
      url,
      parentId: created.id,
    })
    assert.equal(uncertain.status, 'unknown')
    const final = (await (await open()).get(created.id))?.value
    assert.ok(final?.kind === 'folder')
    assert.equal(final.children.length, 2)
    const beforeRotation = await open()
    const bundle = await pds.load({ collection: 'crypto', ids: ['keys'] })
    const modified = bundle.state.modified + 1
    await bundle.commit(modified, new Map([['keys', { ...keys, modified }]]))
    assert.equal((await beforeRotation.update(added.id, { title: 'Outdated' })).status, 'conflict')
  } finally {
    await db.close()
  }
})

test('bookmark metadata conditions ignore unrelated Sync activity in both libraries', async () => {
  const db = new Store(':memory:')
  try {
    const pds = space(did, keyId)
    const options = await library(db, 'https://storage.example.org', pds)
    const read = (scope: '1' | 'zen', headers = {}) =>
      options(scope).request('/info/collections', { method: 'GET', headers })
    for (const scope of ['1', 'zen'] as const) {
      assert.equal((await read(scope)).headers.get('x-last-modified'), '0.00')
    }
    // Bookmark metadata also advertises Zen; Zen metadata omits bookmarks.
    for (const [collection, modified, bookmarkTime, zenTime] of [
      ['crypto', 1, 1, 1],
      ['spaces', 2, 2, 2],
      ['bookmarks', 3, 3, 2],
      ['history', 4, 3, 2],
    ] as const) {
      const store = await pds.load({ collection, ids: ['row'] })
      await store.commit(modified, new Map([['row', { id: 'row', modified, payload: 'opaque' }]]))
      for (const [scope, visible] of [
        ['1', bookmarkTime],
        ['zen', zenTime],
      ] as const) {
        const response = await read(scope)
        assert.equal(response.headers.get('x-last-modified'), visible.toFixed(2))
        assert.equal((await read(scope, { 'x-if-modified-since': String(visible) })).status, 304)
        assert.equal((await read(scope, { 'x-if-unmodified-since': String(visible) })).status, 200)
        assert.equal(
          (await read(scope, { 'x-if-unmodified-since': String(visible - 1) })).status,
          412,
        )
      }
    }
  } finally {
    await db.close()
  }
})

test('rotating keys invalidates cached bookmarks even when their count and timestamp are unchanged', async () => {
  const db = new Store(':memory:')
  try {
    const pds = space(did, keyId)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': { modified: 1, items: { ':example_link': record(bookmarks, link) } },
      },
    })
    const options = await library(db, 'https://storage.example.org', pds)
    const recovery = await importRecoveryKey(recoveryKey)
    const signal = new AbortController().signal
    const load = bookmarkSource(
      () => openBookmarkSnapshot(options('1'), recovery, signal),
      signal,
      () => {},
    )
    assert.equal([...(await load()).rows].length, 1)
    const bundle = await pds.load({ collection: 'crypto', ids: ['keys'] })
    await bundle.commit(
      2,
      new Map([['keys', record(root, { id: 'keys', default: pair(fallback) }, 2)]]),
    )
    const refreshed = await load()
    assert.equal(refreshed.unreadable, 1)
    assert.deepEqual([...refreshed.rows], [])
  } finally {
    await db.close()
  }
})

test('bookmark viewer restarts a stale page, merges updates and notices physical removals and unreadable rows', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const pds = space(did, keyId)
    const links = Array.from({ length: 120 }, (_, i) =>
      record(bookmarks, { ...link, id: String(i).padStart(12, '0') }),
    )
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': {
          modified: 1,
          items: Object.fromEntries(links.map((row) => [':' + row.id, row])),
        },
      },
    })
    const options = await library(db, origin, pds)
    const transport = options('1')
    const recovery = await importRecoveryKey(recoveryKey)
    const id = links[0].id
    const change = async (time: number, row: StoredRecord | null) => {
      const store = await pds.load({ collection: 'bookmarks', ids: [id] })
      await store.commit(time, new Map([[id, row]]))
    }
    let interrupt = true
    const signal = new AbortController().signal
    const concurrent: SyncStorageOptions = {
      ...transport,
      async request(path, init) {
        if (interrupt && path.includes('offset=')) {
          interrupt = false
          await change(2, record(bookmarks, { ...link, id, title: 'Concurrent' }, 2))
        }
        return transport.request(path, init)
      },
    }
    const load = bookmarkSource(
      () => openBookmarkSnapshot(concurrent, recovery, signal),
      signal,
      () => {},
    )
    const initial = [...(await load()).rows]
    assert.equal(initial.length, 120)
    assert.deepEqual(initial.find((row) => row.id === id)?.value, {
      kind: 'bookmark',
      title: 'Concurrent',
      url,
      parentId: 'toolbar',
    })
    await change(3, record(bookmarks, { id, deleted: true }, 3))
    const updated = [...(await load()).rows]
    assert.equal(updated.length, 120)
    assert.equal(updated.find((row) => row.id === id)?.value.kind, 'deleted')
    await change(4, null)
    assert.equal([...(await load()).rows].length, 119)
    await change(5, record(fallback, { ...link, id }, 5))
    const partial = await load()
    assert.equal(partial.unreadable, 1)
    assert.equal([...partial.rows].length, 119)
  } finally {
    await db.close()
  }
})

test('signed SDK reads and atomic writes round-trip through the Sync backend and Space', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const issue = await testDevice(db, origin, did, keyId)
    const pds = space(did, keyId)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': {
          modified: 1,
          items: {
            ':toolbar': record(bookmarks, folder),
            ':example_link': record(bookmarks, link),
          },
        },
      },
    })
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    const storage = createTokenStorage(await issue(), (url, init) => app.request(String(url), init))
    const open = () => createClient({ storage, recoveryKey })
    const initial = await open()
    assert.equal(initial.collections.get('bookmarks'), 1)
    assert.equal(await initial.bookmarks.get('absent'), undefined)
    const first = await initial.bookmarks.page({ limit: 1 })
    assert.ok(first.next)
    const second = await initial.bookmarks.page({ cursor: first.next })
    assert.equal(second.items.length, 1)
    assert.notEqual(first.items[0].id, second.items[0].id)
    const result = await initial.bookmarks.create({ parentId: 'toolbar', url, title: 'New' })
    assert.equal(result.status, 'committed')
    await assert.rejects(initial.bookmarks.page({ cursor: first.next }), SyncConflictError)
    assert.deepEqual(await initial.bookmarks.update(link.id, { title: 'Stale' }), {
      status: 'conflict',
    })
    const created = await open()
    const changed = []
    for await (const row of created.bookmarks.scan({ after: 1, pageSize: 1 })) changed.push(row.id)
    assert.deepEqual(changed.sort(), ['toolbar', result.id].sort())
    assert.deepEqual(
      (await created.bookmarks.page({ after: created.collections.get('bookmarks') })).items,
      [],
    )
    const rows = await created.bookmarks.getMany(['toolbar', result.id])
    assert.deepEqual(rows.get('toolbar')?.value, {
      kind: 'folder',
      title: 'Toolbar',
      children: [link.id, result.id],
    })
    const original = rows.get(result.id)?.value
    assert.ok(original?.kind === 'bookmark' && original.dateAdded)
    assert.equal(
      (await created.bookmarks.update(result.id, { title: 'Edited' })).status,
      'committed',
    )
    const edited = await open()
    assert.deepEqual((await edited.bookmarks.get(result.id))?.value, {
      kind: 'bookmark',
      dateAdded: original.dateAdded,
      parentId: 'toolbar',
      title: 'Edited',
      url,
    })
    assert.equal((await edited.bookmarks.delete(result.id)).status, 'committed')
    const after = await (await open()).bookmarks.getMany(['toolbar', result.id])
    assert.deepEqual(after.get('toolbar')?.value, {
      kind: 'folder',
      title: 'Toolbar',
      children: [link.id],
    })
    assert.equal(after.get(result.id)?.value.kind, 'deleted')
    const newFolder = await (
      await open()
    ).bookmarks.createFolder({
      parentId: 'toolbar',
      title: 'Reading',
      position: 0,
    })
    assert.equal(newFolder.status, 'committed')
    const beforeMove = await open()
    const toolbar = (await beforeMove.bookmarks.get('toolbar'))!.value
    assert.ok(toolbar.kind === 'folder')
    assert.deepEqual(toolbar.children, [newFolder.id, link.id])
    assert.equal(
      (await beforeMove.bookmarks.move(link.id, { parentId: newFolder.id })).status,
      'committed',
    )
    const moved = await (
      await open()
    )
      .collection('bookmarks')
      .getMany(['toolbar', link.id, newFolder.id])
    assert.deepEqual(moved.get('toolbar')?.value, { ...folder, children: [newFolder.id] })
    assert.deepEqual(moved.get(link.id)?.value, {
      ...link,
      parentid: newFolder.id,
      parentName: 'Reading',
    })
    const reading = moved.get(newFolder.id)?.value
    assert.ok(reading && typeof reading === 'object' && 'children' in reading)
    assert.deepEqual(reading.children, [link.id])
    const form = await (await open()).forms.create({ name: 'city', value: 'Tokyo' })
    assert.equal(form.status, 'committed')
    assert.deepEqual((await (await open()).forms.get(form.id))?.value, {
      kind: 'form',
      name: 'city',
      value: 'Tokyo',
    })
  } finally {
    await db.close()
  }
})

function fixture(collections: Record<string, StoredRecord[]> = {}) {
  let head: Record<string, StoredRecord[]> = { crypto: [keys], ...collections }
  const batches: ConditionalBatch[] = []
  const pages: string[] = []
  const reads: string[] = []
  let version = 1
  const storage: Storage = {
    async open(requested) {
      assert.equal(requested, keyId)
      const pinned = head
      const revision = String(version)
      return {
        did,
        keyId,
        revision,
        collections: new Map(
          Object.entries(pinned).map(([name, rows]) => [name, rows[0]?.modified ?? 0]),
        ),
        async getMany(name, ids) {
          reads.push(name)
          return new Map(
            (pinned[name] ?? []).filter((row) => ids.includes(row.id)).map((row) => [row.id, row]),
          )
        },
        async page(name, options) {
          pages.push(name)
          const rows = (pinned[name] ?? []).filter((row) => row.modified > (options?.after ?? -1))
          const token = (offset: number) => `${revision}:${name}:${offset}`
          const start =
            options?.cursor === undefined
              ? 0
              : rows.findIndex((_, i) => token(i) === options.cursor)
          if (start < 0) throw new Error('Invalid continuation')
          const items = rows.slice(start, start + Math.min(2, options?.limit ?? 2))
          const end = start + items.length
          return { items, ...(end < rows.length && { next: token(end) }) }
        },
        async commit(batch) {
          batches.push(batch)
          assert.equal(batch[sealed], true)
          assert.equal(batch.did, did)
          assert.equal(batch.keyId, keyId)
          const name = batch.collection
          assert.equal(batch.ifRevision, revision)
          if (revision !== String(version)) return { status: 'conflict' }
          const modified = ++version
          const changed = batch.records.map((row) => {
            const { ciphertext, hmac } = JSON.parse(row.payload)
            assert.equal(
              hmac,
              createHmac('sha256', (name === 'bookmarks' ? bookmarks : fallback).subarray(32))
                .update(ciphertext)
                .digest('hex'),
            )
            return { ...row, modified }
          })
          const unchanged = (head[name] ?? []).filter(
            (row) => !changed.some((item) => item.id === row.id),
          )
          head = { ...head, [name]: [...changed, ...unchanged] }
          return { status: 'committed', id: batch.targetId }
        },
      }
    },
  }
  return {
    storage,
    open: (signal?: AbortSignal) => createClient({ storage, recoveryKey, signal }),
    pages,
    reads,
    batches,
  }
}

const rows = [
  { ...record(bookmarks, link, 3), sortindex: 17 },
  record(bookmarks, { id: 'old', deleted: true }, 2),
  record(bookmarks, { id: 'future', type: 'new-type' }, 2),
  record(bookmarks, { id: 'divider', type: 'separator', parentid: folder.id }),
]

test('scan page size is independent of the total limit', async () => {
  const { open, pages } = fixture({ bookmarks: rows })
  const client = await open()
  const ids = []
  for await (const row of client.bookmarks.scan({ pageSize: 1, limit: 3 })) ids.push(row.id)
  assert.deepEqual(
    ids,
    rows.slice(0, 3).map((row) => row.id),
  )
  assert.equal(pages.length, 3)
})

test('opening reads only crypto/keys; scan pulls short pages on demand and counts every row', async () => {
  const { open, reads, pages } = fixture({ bookmarks: rows })
  const client = await open()
  assert.equal(client.did, did)
  assert.equal(client.revision, '1')
  assert.deepEqual(reads, ['crypto'])
  const scan = client.bookmarks.scan()
  assert.equal(pages.length, 0)
  for await (const row of scan) {
    assert.deepEqual(row, {
      id: link.id,
      modified: 3,
      sortindex: 17,
      value: { kind: 'bookmark', title: link.title, url, parentId: folder.id },
    })
    break
  }
  assert.deepEqual(pages, ['bookmarks'])
  const seen = []
  for await (const row of client.bookmarks.scan({ limit: 3 })) seen.push([row.id, row.value.kind])
  assert.deepEqual(seen, [
    [link.id, 'bookmark'],
    ['old', 'deleted'],
    ['future', 'unsupported'],
  ])
  assert.equal(pages.length, 3)
})

test('page preserves opaque continuations, propagates cursor errors and ends at exhaustion', async () => {
  const { bookmarks, history } = await fixture({ bookmarks: rows }).open()
  const first = await bookmarks.page({ limit: 1 })
  assert.equal(first.items.length, 1)
  assert.ok(first.next)
  await assert.rejects(history.page({ cursor: first.next }), /Invalid continuation/)
  const second = await bookmarks.page({ cursor: first.next, limit: 10 })
  assert.deepEqual(
    second.items.map((row) => row.value),
    [{ kind: 'deleted' }, { kind: 'unsupported' }],
  )
  assert.ok(second.next)
  const last = await bookmarks.page({ cursor: second.next })
  assert.deepEqual(last.items[0].value, { kind: 'separator', parentId: folder.id })
  assert.equal(last.next, undefined)
  for (const limit of [0, -1, 1.5, Infinity])
    await assert.rejects(async () => bookmarks.page({ limit }))
})

test('abort stops a scan even inside a fetched page and prevents subsequent reads', async () => {
  const { open, pages, reads } = fixture({ bookmarks: rows })
  const controller = new AbortController()
  const { signal } = controller
  const client = await open()
  const iterator = client.bookmarks.scan({ signal })[Symbol.asyncIterator]()
  assert.equal((await iterator.next()).done, false)
  controller.abort()
  await assert.rejects(iterator.next(), { name: 'AbortError' })
  await assert.rejects(client.bookmarks.page({ signal }), { name: 'AbortError' })
  await assert.rejects(client.bookmarks.getMany([link.id], { signal }), { name: 'AbortError' })
  await assert.rejects(open(signal), { name: 'AbortError' })
  assert.deepEqual(pages, ['bookmarks'])
  assert.deepEqual(reads, ['crypto'])
})

test('typed reads decode engine fields; generic collections retain unknown fields', async () => {
  const date = 1700000000000123
  const custom = { id: 'custom', nested: { ok: true } }
  const client = await fixture({
    history: [record(fallback, { id: 'h', histUri: url, visits: [{ date, type: 2 }] })],
    tabs: [record(fallback, { id: 't', clientName: 'Phone', tabs: [{ urlHistory: [url] }] })],
    passwords: [
      record(fallback, { id: 'p', hostname: url, username: 'alice', password: 'secret' }),
    ],
    custom: [record(fallback, custom)],
  }).open()
  assert.deepEqual((await client.history.page()).items[0].value, {
    kind: 'history',
    url,
    visits: [{ dateMicros: date, type: 2 }],
  })
  assert.deepEqual((await client.tabs.page()).items[0].value, {
    kind: 'tabs',
    clientName: 'Phone',
    tabs: [{ title: '', urlHistory: [url] }],
  })
  const passwords = await client.passwords.getMany(['missing', 'p', 'p'])
  assert.equal(passwords.size, 1)
  assert.deepEqual(passwords.get('p')?.value, {
    kind: 'password',
    hostname: url,
    username: 'alice',
    password: 'secret',
  })
  assert.deepEqual((await client.collection('custom').page()).items[0].value, custom)
})

test('missing keys, failed authentication and malformed known variants reject instead of dropping rows', async () => {
  await assert.rejects(fixture({ crypto: [] }).open())
  const snapshot = await fixture().storage.open(keyId)
  await assert.rejects(
    createClient({
      storage: {
        async open() {
          return { ...snapshot, keyId: 'other' }
        },
      },
      recoveryKey,
    }),
  )
  for (const bad of [record(fallback, link), record(bookmarks, { ...link, bmkUri: 42 })]) {
    const client = await fixture({ bookmarks: [bad] }).open()
    await assert.rejects(client.bookmarks.page())
    await assert.rejects(client.bookmarks.getMany([link.id]))
    await assert.rejects(client.bookmarks.scan()[Symbol.asyncIterator]().next())
  }
})

test('bookmark writes reject unsupported targets and never retry ambiguous commits', async () => {
  const other = { id: 'example_item', type: 'future' }
  const { storage } = fixture({ bookmarks: [record(bookmarks, other), record(bookmarks, link)] })
  const snapshot = await storage.open(keyId)
  let attempts = 0
  snapshot.commit = async () => {
    attempts++
    return { status: 'unknown' }
  }
  const client = await createClient({ storage: { open: async () => snapshot }, recoveryKey })
  await assert.rejects(client.bookmarks.update(other.id, { title: 'Changed' }))
  await assert.rejects(client.bookmarks.delete(other.id))
  await assert.rejects(client.bookmarks.update(link.id, { url: 'javascript:void(0)' }))
  assert.equal(attempts, 0)
  assert.deepEqual(await client.bookmarks.update(link.id, { url: url + 'changed' }), {
    status: 'unknown',
  })
  assert.equal(attempts, 1)
})

test('typed collections create, patch and tombstone encrypted records without scanning', async () => {
  const { open, batches, pages } = fixture()
  async function roundtrip(
    key:
      | 'forms'
      | 'history'
      | 'passwords'
      | 'tabs'
      | 'preferences'
      | 'extensions'
      | 'creditCards'
      | 'addresses',
    name: string,
    create: (client: Client) => Promise<WriteResult>,
    patch: (client: Client, id: string) => Promise<WriteResult>,
    verify: (raw: Record<string, unknown>) => void,
    ttl?: number,
  ) {
    const start = await open()
    const result = await create(start)
    assert.equal(result.status, 'committed')
    const { id } = result
    assert.equal(batches.at(-1)?.collection, name)
    assert.equal(batches.at(-1)?.records[0].ttl, ttl)
    const fresh = await open()
    const before = (await fresh[key].get(id))!.value
    assert.notEqual(before.kind, 'unsupported')
    assert.deepEqual(await patch(fresh, id), { status: 'committed', id })
    const edited = await open()
    assert.notDeepEqual((await edited[key].get(id))?.value, before)
    verify((await edited.collection(name).get(id))?.value as Record<string, unknown>)
    assert.deepEqual(await edited[key].delete(id), { status: 'committed', id })
    const deleted = await open()
    assert.deepEqual((await deleted[key].get(id))?.value, { kind: 'deleted' })
    assert.deepEqual((await deleted.collection(name).get(id))?.value, { id, deleted: true })
    await assert.rejects(patch(deleted, id))
  }
  await roundtrip(
    'forms',
    'forms',
    (c) => c.forms.create({ name: 'city', value: 'Tokyo' }),
    (c, id) => c.forms.update(id, { value: 'Kyoto' }),
    (r) => assert.equal(r.value, 'Kyoto'),
    94608000,
  )
  await roundtrip(
    'history',
    'history',
    (c) => c.history.create({ url, visits: [{ dateMicros: 1700000000000000, type: 1 }] }),
    (c, id) => c.history.update(id, { title: 'Visited' }),
    (r) => {
      assert.equal(r.histUri, url)
      assert.deepEqual(r.visits, [{ date: 1700000000000000, type: 1 }])
    },
    5184000,
  )
  await roundtrip(
    'tabs',
    'tabs',
    (c) =>
      c.tabs.create({
        id: 'device',
        clientName: 'Browser',
        tabs: [{ title: 'Tab', urlHistory: [url], lastUsed: 123 }],
      }),
    (c, id) => c.tabs.update(id, { clientName: 'Phone' }),
    (r) => {
      assert.equal(r.id, 'device')
      assert.deepEqual(r.tabs, [{ title: 'Tab', urlHistory: [url], lastUsed: 123 }])
    },
    15552000,
  )
  await roundtrip(
    'passwords',
    'passwords',
    (c) =>
      c.passwords.create({ hostname: 'https://example.org', username: 'alice', password: 'first' }),
    (c, id) => c.passwords.update(id, { password: 'second' }),
    (r) => {
      assert.match(String(r.id), /^\{[a-f0-9-]{36}\}$/)
      assert.equal(r.password, 'second')
      assert.equal(r.formSubmitURL, '')
      assert.ok(Number.isSafeInteger(r.timePasswordChanged))
    },
  )
  await roundtrip(
    'preferences',
    'prefs',
    (c) => c.preferences.create({ value: { one: true, two: 'abc' } }),
    (c, id) => c.preferences.update(id, { value: { one: null } }),
    (r) => {
      assert.equal(atob(String(r.id)), '{ec8030f7-c20a-464f-9b0e-13a3a9e97384}')
      assert.deepEqual(r.value, { one: null, two: 'abc' })
    },
  )
  await roundtrip(
    'extensions',
    'addons',
    (c) => c.extensions.create({ addonID: 'example@example.org', enabled: true }),
    (c, id) => c.extensions.update(id, { enabled: false }),
    (r) => {
      assert.equal(r.source, 'amo')
      assert.equal(r.enabled, false)
    },
  )
  await roundtrip(
    'addresses',
    'addresses',
    (c) => c.addresses.create({ name: 'Alice', 'postal-code': '12345' }),
    (c, id) => c.addresses.update(id, { country: 'US' }),
    (r) => {
      assert.deepEqual((r.entry as { version: number }).version, 1)
      assert.equal((r.entry as { 'postal-code': string })['postal-code'], '12345')
    },
  )
  await roundtrip(
    'creditCards',
    'creditcards',
    (c) =>
      c.creditCards.create({
        'cc-number': '4111111111111111',
        'cc-exp-month': 5,
        'cc-exp-year': 2030,
      }),
    (c, id) => c.creditCards.update(id, { 'cc-exp-year': 2032 }),
    (r) => {
      assert.equal((r.entry as { version: number }).version, 3)
      assert.equal((r.entry as { 'cc-exp-year': number })['cc-exp-year'], 2032)
    },
  )
  assert.equal(batches.length, 24)
  assert.equal(pages.length, 0)
})

test('malformed decrypted fields do not escape through validation errors', async () => {
  const { open } = fixture({
    passwords: [
      record(fallback, { id: 'bad', hostname: url, password: { secret: 'private-value' } }),
    ],
  })
  const client = await open()
  await assert.rejects(client.passwords.get('bad'), (error: unknown) => {
    assert.ok(error instanceof Error)
    const report = [String(error), error.stack, String(error.cause), JSON.stringify(error)]
    assert.doesNotMatch(report.join('\n'), /private-value/)
    return true
  })
})

test('a device can republish its tab snapshot only after an authenticated tombstone', async () => {
  const { open } = fixture()
  const input = { id: 'device', clientName: 'Browser', tabs: [] }
  assert.equal((await (await open()).tabs.create(input)).status, 'committed')
  const active = await open()
  await assert.rejects(active.tabs.create(input), /already exists/)
  assert.equal((await active.tabs.delete(input.id)).status, 'committed')
  assert.deepEqual(await (await open()).tabs.create(input), { status: 'committed', id: input.id })
})

test('custom writes guard reserved collections, IDs, collisions and stale revisions', async () => {
  const { open, batches } = fixture()
  const initial = await open()
  for (const name of [
    'crypto',
    'meta',
    'bookmarks',
    'passwords',
    'prefs',
    'addons',
    'clients',
    '../escape',
  ])
    assert.throws(() => initial.custom(name))
  const records = initial.custom('notes')
  await assert.rejects(records.update('missing', { title: 'x' }))
  assert.deepEqual(await records.create({ id: 'a', title: 'old', nested: [1, null] }), {
    status: 'committed',
    id: 'a',
  })
  assert.deepEqual(await records.create({ id: 'b' }), { status: 'conflict' })
  const fresh = (await open()).custom('notes')
  await assert.rejects(fresh.create({ id: 'a' }))
  await assert.rejects(fresh.update('a', { id: 'b' }))
  await assert.rejects(fresh.update('a', { deleted: true }))
  assert.equal((await fresh.update('a', { title: 'new' })).status, 'committed')
  const edited = (await open()).custom('notes')
  assert.deepEqual((await edited.get('a'))?.value, { id: 'a', title: 'new', nested: [1, null] })
  assert.equal((await edited.delete('a')).status, 'committed')
  assert.deepEqual((await (await open()).custom('notes').get('a'))?.value, {
    id: 'a',
    deleted: true,
  })
  assert.equal(batches.length, 4)
})

test('unsupported versions and malformed writes fail before publishing; nested metadata survives edits', async () => {
  const { open, batches } = fixture({
    addresses: [
      record(fallback, { id: 'future', entry: { version: 5 } }),
      record(fallback, {
        id: 'old',
        extra: true,
        entry: { version: 1, name: 'Alice', unknown: 7 },
      }),
    ],
  })
  const c = await open()
  await assert.rejects(c.addresses.delete('future'))
  await assert.rejects(c.addresses.update('future', { country: 'US' }))
  await assert.rejects(
    c.tabs.create({ id: 'device', clientName: 'Phone', tabs: [{ title: 'bad', urlHistory: [] }] }),
  )
  await assert.rejects(
    c.passwords.create({
      hostname: url,
      username: '',
      password: 'x',
      httpRealm: 'realm',
      formSubmitURL: url,
    }),
  )
  await assert.rejects(
    c.creditCards.create({
      'cc-exp-year': 2030,
      'cc-exp-month': 13,
      'cc-number': '4111111111111111',
    }),
  )
  await assert.rejects(c.history.create({ url, visits: [{ dateMicros: -1, type: 1 }] }))
  assert.equal(batches.length, 0)
  await c.addresses.update('old', { name: 'Bob' })
  const raw = (await (await open()).collection('addresses').get('old'))?.value as {
    extra: boolean
    entry: { unknown: number }
  }
  assert.equal(raw.extra, true)
  assert.equal(raw.entry.unknown, 7)
})

test('bookmark edits round-trip through encrypted conditional batches and pinned revisions', async () => {
  const { open, batches } = fixture({
    bookmarks: [record(bookmarks, folder), record(bookmarks, link)],
  })
  const first = await open()
  await assert.rejects(first.bookmarks.delete(folder.id))
  assert.equal(batches.length, 0)
  assert.deepEqual(await first.bookmarks.update(link.id, { title: 'Updated' }), {
    status: 'committed',
    id: link.id,
  })
  assert.deepEqual(await first.bookmarks.update(link.id, { title: 'Stale' }), {
    status: 'conflict',
  })
  assert.equal(batches.length, 2)
  const second = await open()
  const raw = await second.collection('bookmarks').getMany([link.id])
  assert.deepEqual(raw.get(link.id)?.value, { ...link, title: 'Updated' })
  const input = { parentId: folder.id, title: 'New', url }
  const result = await second.bookmarks.create(input)
  assert.equal(result.status, 'committed')
  const { id } = result
  assert.deepEqual(batches[2].records.map((row) => row.id).sort(), [folder.id, id].sort())
  const third = await open()
  const created = await third.bookmarks.getMany([folder.id, id])
  const value = created.get(id)?.value
  assert.ok(value?.kind === 'bookmark' && value.dateAdded && value.dateAdded <= Date.now())
  assert.deepEqual(value, { kind: 'bookmark', dateAdded: value.dateAdded, ...input })
  assert.deepEqual(created.get(folder.id)?.value, {
    kind: 'folder',
    title: folder.title,
    children: [link.id, id],
  })
  assert.deepEqual(await third.bookmarks.delete(id), { status: 'committed', id })
  assert.deepEqual(batches[3].records.map((row) => row.id).sort(), [folder.id, id].sort())
  const fourth = await open()
  const deleted = await fourth.collection('bookmarks').getMany([folder.id, id])
  assert.deepEqual(deleted.get(id)?.value, { id, deleted: true })
  assert.deepEqual(deleted.get(folder.id)?.value, folder)
})
