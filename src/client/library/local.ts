import { whileActive } from './wait.ts'
import {
  decodeBookmark,
  type Bookmark,
  type ImportedRecoveryKey,
  type Row,
  type StoredRecord,
} from '../../../packages/client/index.ts'
import type { LibraryCache } from '../library-cache.ts'
import { parseInspectorJson } from '../../../packages/client/inspector-json.ts'

export type LibraryRecords = { bookmarks: Row<Bookmark>; spaces: unknown; history: unknown }
type Collection = keyof LibraryRecords
type Reader = Pick<LibraryCache, 'read'>

// Earlier formats lacked the authenticated Firefox key bundle. A live read
// replaces them without attempting to migrate or guess key material.
export const snapshotVersion = 3

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function record(value: unknown, maximum: number): StoredRecord | undefined {
  if (!value || typeof value !== 'object') return
  const { id, modified, payload, sortindex } = value as Record<string, unknown>
  if (
    typeof id !== 'string' ||
    !/^[ -~]{1,64}$/.test(id) ||
    !timestamp(modified) ||
    modified > maximum ||
    typeof payload !== 'string' ||
    payload.length > 262144
  )
    return
  if (sortindex === undefined) return { id, modified, payload }
  if (
    typeof sortindex !== 'number' ||
    !Number.isSafeInteger(sortindex) ||
    Math.abs(sortindex) > 999999999
  )
    return
  return { id, modified, payload, sortindex }
}

async function decode(
  saved: unknown,
  root: ImportedRecoveryKey,
  signal: AbortSignal,
  collection: Collection,
) {
  try {
    signal.throwIfAborted()
    if (!saved || typeof saved !== 'object') return
    const {
      version,
      collection: name,
      modified,
      crypto,
      meta,
      hasZen,
      count,
      records,
      keys,
    } = saved as Record<string, unknown>
    if (
      version !== snapshotVersion ||
      name !== collection ||
      !timestamp(modified) ||
      !timestamp(crypto) ||
      (meta !== null && !timestamp(meta)) ||
      typeof hasZen !== 'boolean' ||
      !Array.isArray(records) ||
      !records.length ||
      count !== records.length
    )
      return
    const bundle = record(keys, crypto)
    if (bundle?.id !== 'keys') return
    const ciphertext = new Map<string, StoredRecord>()
    for (const value of records) {
      const row = record(value, modified)
      if (!row || ciphertext.has(row.id)) return
      ciphertext.set(row.id, row)
    }
    const local = await root.openKeys(bundle)
    signal.throwIfAborted()
    const rows = new Map<string, unknown>()
    const encrypted = [...ciphertext.values()]
    for (let start = 0; start < encrypted.length; start += 8) {
      signal.throwIfAborted()
      const batch = encrypted.slice(start, start + 8)
      const values = await Promise.all(
        batch.map((row) =>
          collection === 'bookmarks'
            ? decodeBookmark(local, row, signal)
            : collection === 'history'
              ? local.decrypt(collection, row, parseInspectorJson)
              : local.decrypt('spaces', row),
        ),
      )
      signal.throwIfAborted()
      batch.forEach((row, i) => rows.set(row.id, values[i]))
    }
    signal.throwIfAborted()
    return {
      modified,
      crypto,
      meta: meta ?? undefined,
      hasZen,
      keys: bundle,
      ciphertext,
      rows: rows as ReadonlyMap<string, unknown>,
    }
  } catch {
    // A single unreadable record invalidates the entire local preview.
    signal.throwIfAborted()
  }
}

// The cache's observed head is mutable per reader and collection. A later
// explicit read on the same adapter must retire earlier publication rights.
const observations = new WeakMap<Reader['read'], Map<Collection, symbol>>()

function observe(cache: Reader, collection: Collection, signal: AbortSignal) {
  const heads = observations.get(cache.read) ?? new Map<Collection, symbol>()
  observations.set(cache.read, heads)
  const token = Symbol()
  heads.set(collection, token)
  let settled = false
  const snapshot = (async () => {
    try {
      const value = await cache.read(collection, signal)
      signal.throwIfAborted()
      settled = true
      return value
    } catch {
      return undefined
    }
  })()
  return {
    snapshot,
    current: () => settled && heads.get(collection) === token,
  }
}

type Pending = {
  read: Reader['read']
  keyId: string
  collection: Collection
  result: ReturnType<typeof decode>
  cancel: AbortController
  operation: AbortSignal
  observation: ReturnType<typeof observe>
}
const pending = new WeakMap<AbortSignal, Pending>()

export async function previewSnapshot<C extends Collection>(
  cache: Reader,
  root: ImportedRecoveryKey,
  signal: AbortSignal,
  collection: C,
  previewSignal?: AbortSignal,
) {
  signal.throwIfAborted()
  if (previewSignal?.aborted) return
  const prior = pending.get(signal)
  prior?.cancel.abort()
  const cancel = new AbortController()
  const operation = AbortSignal.any([
    signal,
    cancel.signal,
    ...(previewSignal ? [previewSignal] : []),
  ])
  const observation = observe(cache, collection, signal)
  const result = whileActive(operation, async () => {
    const snapshot = await observation.snapshot
    if (!operation.aborted && observation.current())
      return decode(snapshot, root, operation, collection)
  })
  const entry = {
    read: cache.read,
    keyId: root.keyId,
    collection,
    result,
    cancel,
    operation,
    observation,
  }
  pending.set(signal, entry)
  if (!prior) signal.addEventListener('abort', () => pending.delete(signal), { once: true })
  const saved = await entry.result
  signal.throwIfAborted()
  if (!saved || entry.operation.aborted || !entry.observation.current()) return
  return { ...saved, rows: saved.rows as ReadonlyMap<string, LibraryRecords[C]> }
}

// Finish observing the cache generation BEFORE requesting a live revision.
// Defer Firefox decoding until the live key bundle has opened.
export async function observeLocal<C extends Collection>(
  cache: Reader,
  signal: AbortSignal,
  collection: C,
) {
  signal.throwIfAborted()
  const prior = pending.get(signal)
  const entry = prior?.read === cache.read && prior.collection === collection ? prior : undefined
  if (entry) pending.delete(signal)
  const observation = entry?.observation ?? observe(cache, collection, signal)
  if (entry) await entry.result
  else await observation.snapshot
  signal.throwIfAborted()
  // A timed-out preview may still be reading a deletion marker. Do not
  // wait for it or allow its late completion to authorize this live read.
  if (!observation.current()) return
  return {
    current: observation.current,
    async restore(root: ImportedRecoveryKey) {
      if (!observation.current() || (entry && entry.keyId !== root.keyId)) return
      const saved = entry
        ? await entry.result
        : await decode(await observation.snapshot, root, signal, collection)
      signal.throwIfAborted()
      if (!saved || !observation.current() || entry?.operation.aborted) return
      return { ...saved, rows: saved.rows as ReadonlyMap<string, LibraryRecords[C]> }
    },
  }
}
