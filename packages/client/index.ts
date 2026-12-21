import { importRecoveryKey } from './crypto.js'
import { bookmarkWrites } from './writes.js'
import { bookmark } from './views.js'
import { collectionPattern } from './wire.js'
import {
  recordWrites,
  historyFormat,
  tabsFormat,
  passwordFormat,
  formFormat,
  addressFormat,
  cardFormat,
  preferenceFormat,
  extensionFormat,
  customFormat,
  type Format,
} from './records.js'
import type {
  Bookmark,
  Client,
  ClientOptions,
  Collection,
  CollectionScanOptions,
  LocalCrypto,
  Row,
  ScanOptions,
  Snapshot,
  StoredRecord,
} from './types.js'

export type * from './types.js'
export { deriveKeyId, importRecoveryKey, unlock } from './crypto.js'
export * from './storage.js'
export * from './space.js'
export { createTokenStorage, type SyncToken } from './token.js'

async function decodeRow<T>(
  crypto: Pick<LocalCrypto, 'decrypt'>,
  name: string,
  record: StoredRecord,
  decode: (value: unknown) => T,
  signal?: AbortSignal,
): Promise<Row<T>> {
  signal?.throwIfAborted()
  const value = decode(await crypto.decrypt(name, record))
  signal?.throwIfAborted()
  const { id, modified, sortindex } = record
  return { id, modified, ...(sortindex !== undefined && { sortindex }), value }
}

/** Authenticate and project one local Sync record without opening writable storage. */
export function decodeBookmark(
  crypto: Pick<LocalCrypto, 'decrypt'>,
  record: StoredRecord,
  signal?: AbortSignal,
): Promise<Row<Bookmark>> {
  return decodeRow(crypto, 'bookmarks', record, bookmark, signal)
}

function collection<T>(
  snapshot: Snapshot,
  crypto: LocalCrypto,
  name: string,
  decode: (value: unknown) => T,
): Collection<T> {
  if (!collectionPattern.test(name) || ['.', '..', 'crypto', 'meta'].includes(name))
    throw new Error('Expected an encrypted data collection')

  const read = (record: StoredRecord, signal?: AbortSignal) =>
    decodeRow(crypto, name, record, decode, signal)

  async function fetchPage(options: ScanOptions) {
    const { signal, limit, cursor } = options
    signal?.throwIfAborted()
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
      throw new RangeError('Expected a positive limit')
    const page = await snapshot.page(name, options)
    signal?.throwIfAborted()
    if (page.next !== undefined && (!page.next || page.next === cursor))
      throw new Error('Invalid continuation cursor')
    if (limit !== undefined && page.items.length > limit)
      throw new Error('Storage exceeded page limit')
    return page
  }

  async function* readPage(
    items: readonly StoredRecord[],
    { signal, concurrency = 1, onUnreadable }: CollectionScanOptions,
  ) {
    for (let start = 0; start < items.length; start += concurrency) {
      signal?.throwIfAborted()
      const batch = items.slice(start, start + concurrency)
      // Observe every rejection, but deliver failures and callbacks only in pull order.
      const results = await Promise.allSettled(batch.map((record) => read(record, signal)))
      for (const [index, result] of results.entries()) {
        signal?.throwIfAborted()
        if (result.status === 'fulfilled') yield result.value
        else {
          if (!onUnreadable) throw result.reason
          await onUnreadable(batch[index].id)
          signal?.throwIfAborted()
        }
      }
    }
  }

  const result: Collection<T> = {
    async *scan(options = {}) {
      let { limit, cursor } = options
      const { signal, pageSize, after, concurrency = 1, onUnreadable } = options
      if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8)
        throw new RangeError('Expected concurrency between 1 and 8')
      if (pageSize !== undefined && (!Number.isSafeInteger(pageSize) || pageSize < 1))
        throw new RangeError('Expected a positive page size')
      if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
        throw new RangeError('Expected a positive limit')
      do {
        const size = pageSize === undefined ? limit : Math.min(pageSize, limit ?? pageSize)
        const page = await fetchPage({ limit: size, cursor, signal, after })
        for await (const row of readPage(page.items, { signal, concurrency, onUnreadable })) {
          yield row
          if (limit !== undefined && --limit === 0) return
        }
        cursor = page.next
      } while (cursor !== undefined)
    },
    async page(options = {}) {
      const { items, next } = await fetchPage(options)
      const rows = []
      for await (const row of readPage(items, { signal: options.signal, concurrency: 8 }))
        rows.push(row)
      return { items: rows, ...(next !== undefined && { next }) }
    },
    async get(id, options) {
      return (await result.getMany([id], options)).get(id)
    },
    async getMany(ids, options = {}) {
      options.signal?.throwIfAborted()
      const wanted = new Set(ids)
      const rows = new Map<string, Row<T>>()
      if (!wanted.size) return rows
      const records = await snapshot.getMany(name, [...wanted], options)
      options.signal?.throwIfAborted()
      for (const [id, record] of records) {
        if (!wanted.has(id) || id !== record.id) throw new Error('Unexpected Sync record')
        rows.set(id, await read(record, options.signal))
      }
      return rows
    },
  }
  return result
}

export async function createClient({
  storage,
  recoveryKey,
  signal,
}: ClientOptions): Promise<Client> {
  signal?.throwIfAborted()
  const root = typeof recoveryKey === 'string' ? await importRecoveryKey(recoveryKey) : recoveryKey
  const { keyId } = root
  signal?.throwIfAborted()
  const snapshot = await storage.open(keyId, { signal })
  signal?.throwIfAborted()
  if (!snapshot.did || !snapshot.revision || snapshot.keyId !== keyId)
    throw new Error('Invalid Sync snapshot or key mismatch')
  if (typeof snapshot.commit !== 'function') throw new Error('Writable storage required')
  const keys = (await snapshot.getMany('crypto', ['keys'], { signal })).get('keys')
  signal?.throwIfAborted()
  if (!keys) throw new Error('Missing crypto/keys')
  const crypto = await root.openKeys(keys)
  signal?.throwIfAborted()
  function writable<T>(format: Format<T>) {
    return {
      ...collection(snapshot, crypto, format.name, format.decode),
      ...recordWrites(snapshot, crypto, format),
    }
  }
  return {
    did: snapshot.did,
    revision: snapshot.revision,
    collections: snapshot.collections,
    bookmarks: {
      ...collection(snapshot, crypto, 'bookmarks', bookmark),
      ...bookmarkWrites(snapshot, crypto),
    },
    history: writable(historyFormat),
    tabs: writable(tabsFormat),
    passwords: writable(passwordFormat),
    forms: writable(formFormat),
    addresses: writable(addressFormat),
    creditCards: writable(cardFormat),
    preferences: writable(preferenceFormat),
    extensions: writable(extensionFormat),
    custom: (name) => writable(customFormat(name)),
    collection: (name) => collection(snapshot, crypto, name, (value) => value),
  }
}
