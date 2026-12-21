import { afterEach, expect, test, vi } from 'vitest'
import { createLibraryCache } from '../../src/client/library-cache'
import {
  inspectTrust,
  stopTrust,
  trust,
  unseal,
  type SpaceTrust,
} from '../../src/client/library-trust'
import { legacyPause } from '../../test/support/legacy-pause'

const record = { id: 'opaque-id', modified: 12345, payload: 'original Firefox ciphertext' }
const snapshot = {
  version: 3,
  collection: 'bookmarks',
  modified: 12345,
  crypto: 10,
  keys: { id: 'keys', modified: 10, payload: 'fixture encrypted bundle' },
  hasZen: true,
  meta: null,
  count: 1,
  records: [record],
}
const spaces = { ...snapshot, collection: 'spaces' }
const second = { id: 'second', modified: 321, payload: 'second ciphertext' }
const pair = withRecords([record, second])

function withRecords(records: (typeof record)[], modified = snapshot.modified) {
  return { ...snapshot, modified, count: records.length, records }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function setup(value = 'fixture', space?: SpaceTrust) {
  const session = { did: `did:plc:${crypto.randomUUID()}`, binding: 'session' }
  const account = space ? session : { ...session, keyId: 'key', trustBinding: 'link' }
  const controller = new AbortController()
  const { signal } = controller
  const revision = await trust(account, value, undefined, signal, space)
  if (!revision) throw Error('Missing trust')
  const open = (verified = space) => createLibraryCache(account, revision, signal, verified)
  return { account, revision, controller, open, cache: open() }
}

async function withBookmarks(initial = snapshot) {
  const fixture = await setup()
  await fixture.cache.write('bookmarks', initial)
  return fixture
}

function pauseNextEncryption() {
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
  const started = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => {
    started.resolve()
    await resume.promise
    return encrypt(...args)
  })
  return { started: started.promise, resume: resume.resolve }
}

function afterNext(method: 'encrypt' | 'decrypt', change: () => Promise<unknown>) {
  const run = crypto.subtle[method].bind(crypto.subtle)
  vi.spyOn(crypto.subtle, method).mockImplementationOnce(async (...args) => {
    const bytes = await run(...args)
    await change()
    return bytes
  })
}

function onRequest<Args extends unknown[], R extends IDBRequest>(
  method: (...args: Args) => R,
  run: (request: R) => void,
) {
  return function (this: IDBObjectStore, ...args: Args) {
    const request = method.apply(this, args)
    run(request)
    return request
  }
}

// Scope both key and row inspection to this fixture, even with other suites running.
async function fixtureStore(did: string, mode: IDBTransactionMode) {
  const id = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(did))
  const range = IDBKeyRange.bound([id], [id, []], false, true)
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('at-fire-sync:library')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  const tx = db.transaction('accounts', mode)
  db.close()
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
  return { rows: tx.objectStore('accounts'), id, range, done }
}

// A storage viewer can display distinct binary keys identically.
async function persistedKeys(did: string) {
  const { rows, id, range, done } = await fixtureStore(did, 'readonly')
  const account = rows.getKey(id)
  const cache = rows.getAllKeys(range)
  await done
  if (!account.result) throw Error('Missing account slot')
  return { account: account.result, cache: cache.result }
}

test('identically displayed binary keys reopen distinct trusted accounts and collections', async () => {
  const fixtures = await Promise.all(
    ['first', 'second'].map(async (label) => {
      const { account, controller, cache } = await setup(label)
      await cache.write('bookmarks', { ...snapshot, label })
      await cache.write('spaces', { ...spaces, label })
      controller.abort()
      return { account, label }
    }),
  )

  const keys = await Promise.all(fixtures.map(({ account }) => persistedKeys(account.did)))
  for (const { account, cache } of keys) {
    expect(account instanceof ArrayBuffer && account.byteLength === 32).toBe(true)
    expect(String(account)).toBe('[object ArrayBuffer]')
    expect(cache).toHaveLength(4)
    const hashes = cache.map((key) => {
      if (!Array.isArray(key)) throw Error('Expected compound key')
      expect(key.length).toBe(key[2] === 0 ? 3 : 4)
      expect(key[0] instanceof ArrayBuffer && indexedDB.cmp(key[0], account) === 0).toBe(true)
      if (!(key[1] instanceof ArrayBuffer)) throw Error('Expected binary collection key')
      expect(key[1].byteLength).toBe(32)
      if (key[2] !== 0) {
        expect(key[2]).toBe(1)
        expect(typeof key[3]).toBe('string')
      }
      return key[1]
    })
    expect(indexedDB.cmp(hashes[0]!, hashes[1]!)).toBe(0)
    expect(indexedDB.cmp(hashes[0]!, hashes[2]!)).not.toBe(0)
  }
  expect(indexedDB.cmp(keys[0]!.account, keys[1]!.account)).not.toBe(0)

  for (const { account, label } of fixtures) {
    const restored = structuredClone(account)
    const { saved, revision, paused } = await inspectTrust(restored)
    if (!saved || !revision || paused) throw Error('Missing active trust after reopen')
    expect((await unseal(restored, saved)) === label).toBe(true)
    const cache = createLibraryCache(restored, revision, new AbortController().signal)
    for (const collection of ['bookmarks', 'spaces']) {
      expect(await cache.read(collection)).toEqual({ ...snapshot, label, collection })
    }
  }
})

type Stored = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer; key: CryptoKey }

async function entries(did: string, change?: (row: Stored, cursor: IDBCursorWithValue) => void) {
  const { rows, range, done } = await fixtureStore(did, 'readwrite')
  const result: Stored[] = []
  const read = rows.openCursor(range)
  read.onsuccess = () => {
    const cursor = read.result
    if (!cursor) return
    result.push(cursor.value)
    change?.(cursor.value, cursor)
    cursor.continue()
  }
  await done
  return result
}

test('a fresh unlock reads the encrypted snapshot; the recovery device key cannot decrypt it', async () => {
  const { account, revision, open } = await withBookmarks()
  expect(await open().read('bookmarks')).toEqual(snapshot)
  const [stored, row] = await entries(account.did)
  expect(Object.keys(stored!).sort()).toEqual(['ciphertext', 'iv', 'key', 'version'])
  expect(Object.keys(row!).sort()).toEqual(['ciphertext', 'iv'])
  expect(stored!.key.extractable).toBe(false)
  expect(new TextDecoder().decode(stored!.ciphertext)).not.toContain('opaque-id')
  expect(new TextDecoder().decode(row!.ciphertext)).not.toContain('opaque-id')
  const { saved } = await inspectTrust(account)
  const params = { name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) }
  const probe = await crypto.subtle.encrypt(params, stored!.key, new Uint8Array(1))
  await expect(crypto.subtle.decrypt(params, saved!.key, probe)).rejects.toThrow()
  for (const changes of [{ binding: 'other' }, { trustBinding: 'other' }, { keyId: 'other' }]) {
    const wrong = createLibraryCache(
      { ...account, ...changes },
      revision,
      new AbortController().signal,
    )
    expect(await wrong.read('bookmarks')).toBeUndefined()
    await wrong.write('spaces', spaces)
  }
  expect(await open().read('spaces')).toBeUndefined()
})

test('a stale tab cannot replace another tab’s committed snapshot', async () => {
  const { cache, open } = await withBookmarks()
  const other = open()
  expect(await other.read('bookmarks')).toEqual(snapshot)
  const latest = { ...snapshot, modified: 30000 }
  await other.write('bookmarks', latest)
  await cache.write('bookmarks', { ...snapshot, modified: 20000 })
  expect(await cache.read('bookmarks')).toEqual(latest)
  await cache.write('bookmarks', snapshot)
  expect(await open().read('bookmarks')).toEqual(latest)
})

test('a later write can recover from a conflict without replaying older or tied snapshots', async () => {
  const { cache, open } = await withBookmarks()
  const other = open()
  await other.read('bookmarks')
  const winner = { ...snapshot, modified: 20000, hasZen: false }
  await other.write('bookmarks', winner)
  const newer = { ...snapshot, modified: 30000 }
  await cache.write('bookmarks', newer)
  expect(await open().read('bookmarks')).toEqual(winner)
  await cache.write('bookmarks', { ...snapshot, modified: 15000 })
  await cache.write('bookmarks', { ...snapshot, modified: 20000 })
  await cache.invalidate!('bookmarks')
  expect(await open().read('bookmarks')).toEqual(winner)
  await cache.write('bookmarks', newer)
  expect(await open().read('bookmarks')).toEqual(newer)
})

test('invalidation removes only the observed collection, including its device key, and preserves trust', async () => {
  const { cache, open, account, revision } = await withBookmarks(pair)
  await cache.write('spaces', spaces)
  await open().invalidate!('bookmarks')
  expect(await open().read('bookmarks')).toEqual(pair)
  await cache.invalidate!('bookmarks')
  expect(await open().read('bookmarks')).toBeUndefined()
  expect(await open().read('spaces')).toEqual(spaces)
  const rows = await entries(account.did)
  expect(rows).toHaveLength(3)
  expect(rows.filter((row) => row.key)).toHaveLength(1)
  expect(rows.filter((row) => row.ciphertext)).toHaveLength(2)
  expect((await inspectTrust(account)).revision).toBe(revision)
  await stopTrust(account.did, true)
  expect(await entries(account.did)).toHaveLength(0)
})

test('stale invalidation cannot delete a new version or a replacement trust’s snapshot', async () => {
  const { account, revision, controller, cache, open } = await withBookmarks()
  const other = open()
  await other.read('bookmarks')
  const newer = { ...snapshot, modified: 20000 }
  await other.write('bookmarks', newer)
  await cache.invalidate!('bookmarks')
  expect(await open().read('bookmarks')).toEqual(newer)
  const replaced = await trust(account, 'replacement', revision, controller.signal)
  const fresh = createLibraryCache(account, replaced!, controller.signal)
  await fresh.write('bookmarks', pair)
  await other.invalidate!('bookmarks')
  expect(await fresh.read('bookmarks')).toEqual(pair)
})

test('pending writes from empty and populated tabs cannot recreate an invalidated snapshot', async () => {
  const { cache, open } = await setup()
  const empty = open()
  expect(await empty.read('bookmarks')).toBeUndefined()
  await cache.write('bookmarks', snapshot)
  const stale = open()
  await stale.read('bookmarks')
  const { started, resume } = pauseNextEncryption()
  const pending = stale.write('bookmarks', pair)
  await started
  await cache.invalidate!('bookmarks')
  resume()
  await pending
  const late = { ...snapshot, modified: 50000 }
  await empty.write('bookmarks', late)
  await empty.write('bookmarks', late)
  await stale.write('bookmarks', late)
  await cache.write('bookmarks', snapshot)
  expect(await open().read('bookmarks')).toBeUndefined()

  const fresh = open()
  expect(await fresh.read('bookmarks')).toBeUndefined()
  const replacement = { ...snapshot, modified: 22000 }
  await fresh.write('bookmarks', replacement)
  await stale.write('bookmarks', late)
  await empty.write('bookmarks', late)
  expect(await open().read('bookmarks')).toEqual(replacement)
  expect(await stale.read('bookmarks')).toEqual(replacement)
  await stale.write('bookmarks', late)
  expect(await open().read('bookmarks')).toEqual(late)
})

test('invalidating an observed miss fences pending initial writes, including after a prior deletion', async () => {
  const { cache, open } = await setup()
  for (let i = 0; i < 2; i++) {
    const pending = open()
    expect(await pending.read('bookmarks')).toBeUndefined()
    expect(await cache.read('bookmarks')).toBeUndefined()
    await cache.invalidate!('bookmarks')
    await pending.write('bookmarks', snapshot)
    expect(await open().read('bookmarks')).toBeUndefined()
  }
})

test('invalidation is ordered after queued writes and the owner can publish fresher data', async () => {
  const { cache, open } = await setup()
  await Promise.all([
    cache.write('bookmarks', snapshot),
    cache.write('bookmarks', pair),
    cache.invalidate!('bookmarks'),
  ])
  expect(await open().read('bookmarks')).toBeUndefined()
  const newer = { ...pair, modified: 20000 }
  await cache.write('bookmarks', newer)
  expect(await open().read('bookmarks')).toEqual(newer)
})

test.each(['read', 'write', 'invalidate'])(
  'cancelling a cache %s aborts its transaction without locking the session',
  async (phase) => {
    const { cache, account, controller, revision, open } = await setup()
    await cache.write('spaces', spaces)
    const view = new AbortController()
    const finished = Promise.withResolvers<string>()
    function interrupt(request: IDBRequest) {
      const transaction = request.transaction!
      transaction.addEventListener('abort', () => finished.resolve('abort'))
      transaction.addEventListener('complete', () => finished.resolve('complete'))
      // Cancel after the request succeeds, while the transaction is still
      // active. A promise race without transaction cancellation would commit.
      request.addEventListener('success', () => view.abort())
    }
    const store = IDBObjectStore.prototype
    const { getAll, put } = store
    if (phase === 'read')
      vi.spyOn(store, 'getAll').mockImplementationOnce(onRequest(getAll, interrupt))
    else vi.spyOn(store, 'put').mockImplementationOnce(onRequest(put, interrupt))
    if (phase === 'read') await cache.read('spaces', view.signal)
    else if (phase === 'write')
      await cache.write('spaces', { ...spaces, modified: 12346 }, view.signal)
    else await cache.invalidate!('spaces', view.signal)
    expect(view.signal.aborted).toBe(true)
    expect(await finished.promise).toBe('abort')
    expect(controller.signal.aborted).toBe(false)
    expect((await inspectTrust(account)).revision).toBe(revision)
    expect(await open().read('spaces')).toEqual(spaces)
    await cache.write('spaces', { ...spaces, modified: 12347 })
    expect(await cache.read('spaces')).toEqual({ ...spaces, modified: 12347 })
  },
)

test('queued cache operations cancelled by a view do not run after an unrelated write', async () => {
  const { cache, open } = await setup()
  const view = new AbortController()
  const { started, resume } = pauseNextEncryption()
  const prior = cache.write('bookmarks', snapshot)
  await started
  const read = cache.read('bookmarks', view.signal)
  const write = cache.write('bookmarks', pair, view.signal)
  const remove = cache.invalidate!('bookmarks', view.signal)
  view.abort()
  resume()
  await Promise.all([prior, write, remove])
  expect(await read).toBeUndefined()
  expect(await open().read('bookmarks')).toEqual(snapshot)
})

test('a concurrent commit during decryption invalidates the entire pending read', async () => {
  const { cache, open } = await withBookmarks()
  const latest = withRecords([{ ...record, payload: 'new ciphertext' }], 20000)
  afterNext('decrypt', () => cache.write('bookmarks', latest))
  expect(await open().read('bookmarks')).toBeUndefined()
  expect(await open().read('bookmarks')).toEqual(latest)
})

test('forgetting while rows are being encrypted prevents publication', async () => {
  const { account, cache } = await withBookmarks()
  afterNext('encrypt', () => stopTrust(account.did, true))
  await cache.write('bookmarks', pair)
  expect(await entries(account.did)).toHaveLength(0)
  expect((await inspectTrust(account)).saved).toBeUndefined()
})

test('unchanged snapshots retain the manifest; edits and deletions preserve unaffected ciphertext', async () => {
  const { account, open } = await withBookmarks(pair)
  const before = await entries(account.did)
  expect(before).toHaveLength(3)
  const next = open()
  expect(await next.read('bookmarks')).toEqual(pair)
  await next.write('bookmarks', structuredClone(pair))
  const unchanged = await entries(account.did)
  expect(unchanged.map((row) => row.ciphertext)).toEqual(before.map((row) => row.ciphertext))

  const updated = { ...record, modified: 20000, payload: 'updated ciphertext' }
  const edited = withRecords([updated, second], 20000)
  await next.write('bookmarks', edited)
  const after = await entries(account.did)
  expect(after).toHaveLength(3)
  const unchangedRows = after
    .slice(1)
    .filter((row) =>
      before.slice(1).some((old) => indexedDB.cmp(old.ciphertext, row.ciphertext) === 0),
    )
  expect(unchangedRows).toHaveLength(1)
  expect(await open().read('bookmarks')).toEqual(edited)

  const removed = withRecords([second], 21000)
  await next.write('bookmarks', removed)
  const remaining = await entries(account.did)
  expect(remaining).toHaveLength(2)
  expect(indexedDB.cmp(remaining[1]!.ciphertext, unchangedRows[0]!.ciphertext)).toBe(0)
  expect(await open().read('bookmarks')).toEqual(removed)
  const empty = withRecords([], 22000)
  await next.write('bookmarks', empty)
  expect(await entries(account.did)).toHaveLength(1)
  expect(await open().read('bookmarks')).toEqual(empty)
})

test('queued metadata and sort index changes survive reopening without exposing metadata', async () => {
  const { account, open, cache } = await setup()
  const update = {
    ...snapshot,
    preview: { marker: 'private fixture' },
    records: [{ ...record, sortindex: 4 }],
  }
  await Promise.all([cache.write('bookmarks', snapshot), cache.write('bookmarks', update)])
  expect(await open().read('bookmarks')).toEqual(update)
  const [head] = await entries(account.did)
  expect(JSON.stringify(head)).not.toContain('private fixture')
  expect(new TextDecoder().decode(head!.ciphertext)).not.toContain('private fixture')
})

test.each(['swap', 'delete', 'damage'])(
  'one record affected by %s invalidates the whole copy until rebuilt',
  async (action) => {
    const { account, open, cache } = await withBookmarks(pair)
    const records = (await entries(account.did)).slice(1)
    await entries(account.did, (row, cursor) => {
      if (row.key) return
      if (action === 'swap') cursor.update(records.pop())
      else if (records.length === 2) {
        records.pop()
        if (action === 'delete') cursor.delete()
        else {
          new Uint8Array(row.ciphertext).fill(0)
          cursor.update(row)
        }
      }
    })
    expect(await cache.read('bookmarks')).toBeUndefined()
    await cache.write('bookmarks', pair)
    expect(await open().read('bookmarks')).toEqual(pair)
  },
)

test('oversized UTF-8 data and duplicate IDs cannot replace the last complete copy', async () => {
  const { open, cache } = await withBookmarks()
  const payload = '界'.repeat(100_000)
  const records = Array.from({ length: 60 }, (_, i) => ({
    id: String(i),
    modified: 12345,
    payload,
  }))
  await cache.write('bookmarks', withRecords(records))
  await cache.write('bookmarks', withRecords([record, record]))
  expect(await open().read('bookmarks')).toEqual(snapshot)
})

test.each(['pause', 'forget', 'replace'])(
  '%s removes only that account’s rows and fences outstanding access',
  async (action) => {
    const { account, cache, revision, controller } = await setup()
    const other = await withBookmarks()
    await cache.write('bookmarks', snapshot)
    await cache.write('spaces', spaces)
    expect(await entries(account.did)).toHaveLength(4)
    afterNext('decrypt', async () => {
      if (action === 'replace') await trust(account, 'other', revision, controller.signal)
      else if (action === 'pause') await legacyPause(account.did)
      else await stopTrust(account.did, true)
    })
    expect(await cache.read('bookmarks')).toBeUndefined()
    await cache.write('bookmarks', snapshot)
    expect(await entries(account.did)).toHaveLength(0)
    expect(await other.open().read('bookmarks')).toEqual(snapshot)
  },
)

test('a verified unlinked Space requires the original binding and a live unlock', async () => {
  const space = { keyId: 'key', trustBinding: 'generation' }
  const { account, controller, cache, open } = await setup('fixture', space)
  await cache.write('bookmarks', snapshot)
  const wrong = open({ ...space, trustBinding: 'other' })
  expect(await wrong.read('bookmarks')).toBeUndefined()
  expect(await cache.read('bookmarks')).toEqual(snapshot)
  controller.abort()
  expect(await cache.read('bookmarks')).toBeUndefined()
  await cache.write('spaces', spaces)
  expect(await entries(account.did)).toHaveLength(2)
})

test('swapped, damaged, malformed and evicted entries are misses and can be replenished', async () => {
  const { account, cache, open } = await withBookmarks()
  await cache.write('spaces', spaces)
  const rows = await entries(account.did)
  await entries(account.did, (_, cursor) => cursor.update(rows.pop()))
  expect(await open().read('bookmarks')).toBeUndefined()
  expect(await open().read('spaces')).toBeUndefined()
  await cache.write('bookmarks', snapshot)
  await entries(account.did, (row, cursor) => {
    new Uint8Array(row.ciphertext).fill(0)
    cursor.update(row)
  })
  expect(await cache.read('bookmarks')).toBeUndefined()
  await entries(account.did, (_, cursor) => cursor.update({ format: 99 }))
  expect(await cache.read('bookmarks')).toBeUndefined()
  await entries(account.did, (_, cursor) => cursor.delete())
  expect(await cache.read('bookmarks')).toBeUndefined()
  await cache.write('bookmarks', snapshot)
  expect(await open().read('bookmarks')).toEqual(snapshot)
})

test('storage denial, quota abort and serialization failures leave the trusted unlock intact', async () => {
  const { cache, account, revision } = await withBookmarks()
  vi.stubGlobal('indexedDB', undefined)
  expect(await cache.read('bookmarks')).toBeUndefined()
  await cache.write('spaces', spaces)
  vi.unstubAllGlobals()
  await cache.write('bookmarks', { ...snapshot, unsupported: 1n })
  const { add } = IDBObjectStore.prototype
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(
    onRequest(add, (request) => request.transaction!.abort()),
  )
  await cache.write('bookmarks', withRecords([{ ...record, payload: 'changed' }], 20000))
  expect(await cache.read('bookmarks')).toEqual(snapshot)
  expect((await inspectTrust(account)).revision).toBe(revision)
})

test('a stalled database open times out without blocking a live read', async () => {
  const { cache } = await setup()
  vi.stubGlobal('indexedDB', { open: () => ({}) })
  await expect(cache.read('bookmarks')).resolves.toBeUndefined()
})
