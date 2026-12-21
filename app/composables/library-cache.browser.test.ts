import { afterEach, expect, test, vi } from 'vitest'
import { createLibraryCache } from '../../src/client/library-cache'
import { inspectTrust, stopTrust, trust, unseal } from '../../src/client/library-trust'
import { legacyPause } from '../../test/support/legacy-pause'

const snapshot = {
  version: 3,
  collection: 'bookmarks',
  modified: 12345,
  crypto: 10,
  keys: { id: 'keys', modified: 10, payload: 'fixture encrypted bundle' },
  hasZen: true,
  meta: null,
  count: 1,
  records: [{ id: 'opaque-id', modified: 12345, payload: 'original Firefox ciphertext' }],
}
const spaces = { ...snapshot, collection: 'spaces' }

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function setup(value = 'fixture') {
  const account = {
    did: `did:plc:${crypto.randomUUID()}`,
    binding: 'session',
    keyId: 'key',
    trustBinding: 'link',
  }
  const controller = new AbortController()
  const revision = await trust(account, value, undefined, controller.signal)
  if (!revision) throw Error('Missing trust')
  const open = () => createLibraryCache(account, revision, controller.signal)
  return { account, revision, controller, open, cache: open() }
}

// Query only the fixture's keys. The string shown by a storage viewer can
// be identical for two binary keys that IndexedDB compares as distinct.
async function persistedKeys(did: string) {
  const id = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(did))
  return new Promise<{ account: IDBValidKey; cache: IDBValidKey[] }>((resolve, reject) => {
    const request = indexedDB.open('at-fire-sync:library')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('accounts')
      db.close()
      const rows = tx.objectStore('accounts')
      const account = rows.getKey(id)
      const cache = rows.getAllKeys(IDBKeyRange.bound([id], [id, []], false, true))
      tx.oncomplete = () => {
        if (!account.result) return reject(Error('Missing account slot'))
        resolve({ account: account.result, cache: cache.result })
      }
      tx.onabort = () => reject(tx.error)
    }
  })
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

// Inspect only this fixture's cache records, even with other browser suites running.
async function entries(did: string, change?: (row: Stored, cursor: IDBCursorWithValue) => void) {
  const id = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(did))
  return new Promise<Stored[]>((resolve, reject) => {
    const request = indexedDB.open('at-fire-sync:library')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('accounts', 'readwrite')
      db.close()
      const result: Stored[] = []
      const read = tx
        .objectStore('accounts')
        .openCursor(IDBKeyRange.bound([id], [id, []], false, true))
      read.onsuccess = () => {
        const cursor = read.result
        if (!cursor) return
        result.push(cursor.value)
        change?.(cursor.value, cursor)
        cursor.continue()
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error)
    }
  })
}

test('a fresh unlock reads the encrypted snapshot; the recovery device key cannot decrypt it', async () => {
  const { account, revision, open, cache } = await setup()
  await cache.write('bookmarks', snapshot)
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
  const { cache, open } = await setup()
  await cache.write('bookmarks', snapshot)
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
  const { cache, open } = await setup()
  await cache.write('bookmarks', snapshot)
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
  const { cache, open, account, revision } = await setup()
  await cache.write('bookmarks', pair)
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
  const { account, revision, controller, cache, open } = await setup()
  await cache.write('bookmarks', snapshot)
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
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
  const started = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => {
    started.resolve()
    await resume.promise
    return encrypt(...args)
  })
  const pending = stale.write('bookmarks', pair)
  await started.promise
  await cache.invalidate!('bookmarks')
  resume.resolve()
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
    if (phase === 'read') {
      const getAll = IDBObjectStore.prototype.getAll
      vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementationOnce(function (
        this: IDBObjectStore,
        ...args
      ) {
        const request = getAll.apply(this, args)
        interrupt(request)
        return request
      })
    } else {
      const put = IDBObjectStore.prototype.put
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (
        this: IDBObjectStore,
        ...args
      ) {
        const request = put.apply(this, args)
        interrupt(request)
        return request
      })
    }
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
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => {
    started.resolve()
    await release.promise
    return encrypt(...args)
  })
  const prior = cache.write('bookmarks', snapshot)
  await started.promise
  const read = cache.read('bookmarks', view.signal)
  const write = cache.write('bookmarks', pair, view.signal)
  const remove = cache.invalidate!('bookmarks', view.signal)
  view.abort()
  release.resolve()
  await Promise.all([prior, write, remove])
  expect(await read).toBeUndefined()
  expect(await open().read('bookmarks')).toEqual(snapshot)
})

test('a concurrent commit during decryption invalidates the entire pending read', async () => {
  const { cache, open } = await setup()
  await cache.write('bookmarks', snapshot)
  const latest = {
    ...snapshot,
    modified: 20000,
    records: [{ ...snapshot.records[0], payload: 'new ciphertext' }],
  }
  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
    const bytes = await decrypt(...args)
    await cache.write('bookmarks', latest)
    return bytes
  })
  expect(await open().read('bookmarks')).toBeUndefined()
  expect(await open().read('bookmarks')).toEqual(latest)
})

test('forgetting while rows are being encrypted prevents publication', async () => {
  const { account, cache } = await setup()
  await cache.write('bookmarks', snapshot)
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => {
    const bytes = await encrypt(...args)
    await stopTrust(account.did, true)
    return bytes
  })
  await cache.write('bookmarks', pair)
  expect(await entries(account.did)).toHaveLength(0)
  expect((await inspectTrust(account)).saved).toBeUndefined()
})

const pair = {
  ...snapshot,
  count: 2,
  records: [...snapshot.records, { id: 'second', modified: 321, payload: 'second ciphertext' }],
}

test('unchanged snapshots retain the manifest; edits and deletions preserve unaffected ciphertext', async () => {
  const { account, open, cache } = await setup()
  await cache.write('bookmarks', pair)
  const before = await entries(account.did)
  expect(before).toHaveLength(3)
  const next = open()
  expect(await next.read('bookmarks')).toEqual(pair)
  await next.write('bookmarks', structuredClone(pair))
  const unchanged = await entries(account.did)
  expect(unchanged.map((row) => row.ciphertext)).toEqual(before.map((row) => row.ciphertext))

  const edited = {
    ...pair,
    modified: 20000,
    records: [
      { ...pair.records[0], modified: 20000, payload: 'updated ciphertext' },
      pair.records[1],
    ],
  }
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

  const removed = { ...edited, modified: 21000, count: 1, records: [edited.records[1]] }
  await next.write('bookmarks', removed)
  const remaining = await entries(account.did)
  expect(remaining).toHaveLength(2)
  expect(indexedDB.cmp(remaining[1]!.ciphertext, unchangedRows[0]!.ciphertext)).toBe(0)
  expect(await open().read('bookmarks')).toEqual(removed)
  const empty = { ...removed, modified: 22000, count: 0, records: [] }
  await next.write('bookmarks', empty)
  expect(await entries(account.did)).toHaveLength(1)
  expect(await open().read('bookmarks')).toEqual(empty)
})

test('queued metadata and sort index changes survive reopening without exposing metadata', async () => {
  const { account, open, cache } = await setup()
  const update = {
    ...snapshot,
    preview: { marker: 'private fixture' },
    records: [{ ...snapshot.records[0], sortindex: 4 }],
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
    const { account, open, cache } = await setup()
    await cache.write('bookmarks', pair)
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
  const { open, cache } = await setup()
  await cache.write('bookmarks', snapshot)
  const payload = '界'.repeat(100_000)
  const records = Array.from({ length: 60 }, (_, i) => ({
    id: String(i),
    modified: 12345,
    payload,
  }))
  await cache.write('bookmarks', { ...snapshot, count: records.length, records })
  await cache.write('bookmarks', {
    ...snapshot,
    count: 2,
    records: [...snapshot.records, ...snapshot.records],
  })
  expect(await open().read('bookmarks')).toEqual(snapshot)
})

test.each(['pause', 'forget', 'replace'])(
  '%s removes only that account’s rows and fences outstanding access',
  async (action) => {
    const { account, cache, revision, controller } = await setup()
    const other = await setup()
    await other.cache.write('bookmarks', snapshot)
    await cache.write('bookmarks', snapshot)
    await cache.write('spaces', spaces)
    expect(await entries(account.did)).toHaveLength(4)
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
      const bytes = await decrypt(...args)
      if (action === 'replace') await trust(account, 'other', revision, controller.signal)
      else if (action === 'pause') await legacyPause(account.did)
      else await stopTrust(account.did, true)
      return bytes
    })
    expect(await cache.read('bookmarks')).toBeUndefined()
    await cache.write('bookmarks', snapshot)
    expect(await entries(account.did)).toHaveLength(0)
    expect(await other.open().read('bookmarks')).toEqual(snapshot)
  },
)

test('a verified unlinked Space requires the original binding and a live unlock', async () => {
  const account = { did: `did:plc:${crypto.randomUUID()}`, binding: 'session' }
  const space = { keyId: 'key', trustBinding: 'generation' }
  const controller = new AbortController()
  const revision = await trust(account, 'fixture', undefined, controller.signal, space)
  const cache = createLibraryCache(account, revision!, controller.signal, space)
  await cache.write('bookmarks', snapshot)
  const wrong = createLibraryCache(account, revision!, controller.signal, {
    ...space,
    trustBinding: 'other',
  })
  expect(await wrong.read('bookmarks')).toBeUndefined()
  expect(await cache.read('bookmarks')).toEqual(snapshot)
  controller.abort()
  expect(await cache.read('bookmarks')).toBeUndefined()
  await cache.write('spaces', spaces)
  expect(await entries(account.did)).toHaveLength(2)
})

test('swapped, damaged, malformed and evicted entries are misses and can be replenished', async () => {
  const { account, cache, open } = await setup()
  await cache.write('bookmarks', snapshot)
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
  const { cache, account, revision } = await setup()
  await cache.write('bookmarks', snapshot)
  vi.stubGlobal('indexedDB', undefined)
  expect(await cache.read('bookmarks')).toBeUndefined()
  await cache.write('spaces', spaces)
  vi.unstubAllGlobals()
  await cache.write('bookmarks', { ...snapshot, unsupported: 1n })
  const original = IDBObjectStore.prototype.add
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(function (
    this: IDBObjectStore,
    ...args
  ) {
    const result = original.apply(this, args)
    this.transaction.abort()
    return result
  })
  await cache.write('bookmarks', {
    ...snapshot,
    modified: 20000,
    records: [{ ...snapshot.records[0], payload: 'changed' }],
  })
  expect(await cache.read('bookmarks')).toEqual(snapshot)
  expect((await inspectTrust(account)).revision).toBe(revision)
})

test('a stalled database open times out without blocking a live read', async () => {
  const { cache } = await setup()
  vi.stubGlobal('indexedDB', { open: () => ({}) })
  await expect(cache.read('bookmarks')).resolves.toBeUndefined()
})
