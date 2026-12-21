import { maxBytes, maxRecords } from './library/limits.ts'
import { whileActive } from './library/wait.ts'
import type { StoredRecord } from '../../packages/client/types.ts'
import { text } from './keys.js'
import {
  accessTrustedCache,
  trustScope,
  type LibraryAccount,
  type SpaceTrust,
} from './library-trust'

export interface LibraryCache {
  read(collection: string, signal?: AbortSignal): Promise<unknown>
  write(collection: string, snapshot: unknown, signal?: AbortSignal): Promise<void>
  invalidate?(collection: string, signal?: AbortSignal): Promise<void>
}

type Sealed = {
  iv: Uint8Array<ArrayBuffer>
  ciphertext: ArrayBuffer
}
type Head = Sealed & { key: CryptoKey; version: string }
type Marker = { version: string; invalidated: true }
type Item = { slot: string; record: StoredRecord; size: number }
type Index = {
  key: CryptoKey
  manifest: string
  items: Map<string, Item>
}
type Observed = {
  version?: string
  generation: string
  modified?: number
  index?: Index
  invalidated?: true
}

const tagBytes = 16

function valid(value: unknown): asserts value {
  if (!value) throw Error('Invalid library cache')
}

function header(collection: string, metadata: Record<string, unknown>, length: number) {
  const { modified } = metadata
  valid(
    metadata.collection === collection &&
      metadata.count === length &&
      length <= maxRecords &&
      typeof modified === 'number' &&
      Number.isFinite(modified) &&
      modified >= 0,
  )
  return modified
}

function storedRecord(value: unknown, maximum: number): StoredRecord {
  valid(value && typeof value === 'object')
  const { id, modified, payload, sortindex } = value as StoredRecord
  valid(
    typeof id === 'string' &&
      /^[ -~]{1,64}$/.test(id) &&
      Number.isFinite(modified) &&
      modified >= 0 &&
      modified <= maximum &&
      typeof payload === 'string' &&
      payload.length <= 262144 &&
      (sortindex === undefined || Number.isSafeInteger(sortindex)),
  )
  return { id, modified, payload, ...(sortindex !== undefined && { sortindex }) }
}

async function seal(key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>, json: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = text.encode(json)
  try {
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      bytes,
    )
    return { iv, ciphertext }
  } finally {
    bytes.fill(0)
  }
}

async function decrypt(key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>, entry: Sealed) {
  valid(
    entry.iv instanceof Uint8Array &&
      entry.iv.length === 12 &&
      entry.ciphertext instanceof ArrayBuffer &&
      entry.ciphertext.byteLength <= maxBytes + tagBytes,
  )
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: entry.iv, additionalData },
    key,
    entry.ciphertext,
  )
  try {
    return new TextDecoder().decode(bytes)
  } finally {
    new Uint8Array(bytes).fill(0)
  }
}

async function parallel<T, U>(values: T[], signal: AbortSignal, work: (value: T) => Promise<U>) {
  const results: U[] = []
  for (let i = 0; i < values.length; i += 32) {
    signal.throwIfAborted()
    results.push(...(await Promise.all(values.slice(i, i + 32).map(work))))
  }
  return results
}

// An IndexedDB open can hang without ever firing an event. Cancel any late
// transaction as well as releasing the caller to continue with the live read.
async function optional<T>(parent: AbortSignal, work: (signal: AbortSignal) => Promise<T>) {
  if (parent.aborted) return
  const signal = AbortSignal.any([parent, AbortSignal.timeout(2000)])
  return whileActive(signal, () => work(signal)).catch(() => undefined)
}

// Construct only after verifying the saved unlock against the live session.
// The caller owns validation of the collection-specific JSON and freshness.
export function createLibraryCache(
  identity: LibraryAccount,
  revision: string,
  signal: AbortSignal,
  verifiedSpace?: SpaceTrust,
): LibraryCache {
  const account = { ...identity }
  const space = verifiedSpace && { ...verifiedSpace }
  const observed = new Map<string, Observed>()
  const conflicts = new Set<string>()
  const pending = new Map<string, Promise<unknown>>()
  signal.addEventListener('abort', () => observed.clear(), { once: true })

  function associated(collection: string, kind: 'head' | 'row', token: string) {
    return text.encode(
      JSON.stringify([
        'library-records-v1',
        trustScope(account, space),
        revision,
        collection,
        kind,
        token,
      ]),
    )
  }

  // Keep the head and all immutable record slots in the trust transaction's
  // account range. Only the encrypted manifest knows the original row order.
  async function access(
    collection: string,
    operation: AbortSignal,
    mode: 'readonly' | 'readwrite',
    run: (rows: IDBObjectStore, prefix: ArrayBuffer[], head?: Head | Marker) => void,
  ) {
    const hash = await crypto.subtle.digest('SHA-256', text.encode(collection))
    await accessTrustedCache(account, revision, space, operation, mode, (rows, id) => {
      const prefix = [id, hash]
      const read = rows.get([...prefix, 0])
      read.onsuccess = () => {
        try {
          operation.throwIfAborted()
          run(rows, prefix, read.result)
        } catch {
          try {
            rows.transaction.abort()
          } catch {
            // The browser may already have aborted the transaction.
          }
        }
      }
    })
    operation.throwIfAborted()
  }

  async function load(collection: string, operation: AbortSignal, refresh = false) {
    let head: Head | Marker | undefined
    let records: IDBRequest<Sealed[]> | undefined
    let keys: IDBRequest<IDBValidKey[]> | undefined
    await access(collection, operation, 'readonly', (rows, prefix, current) => {
      head = current
      if (!current || 'invalidated' in current) return
      const range = IDBKeyRange.bound([...prefix, 1], [...prefix, 2], false, true)
      keys = rows.getAllKeys(range, maxRecords + 1)
      records = rows.getAll(range, maxRecords + 1)
    })
    // Only an explicit read can adopt a deletion marker and start a new
    // generation. A conflict refresh never authorizes deleting another tab's data.
    if (!refresh) {
      conflicts.delete(collection)
      observed.delete(collection)
    }
    if (!head) {
      // An observed miss can also be invalidated: another tab may still be
      // preparing its first write against that same empty slot.
      if (!refresh) observed.set(collection, { generation: '' })
      return
    }
    if ('invalidated' in head) {
      if (!refresh)
        observed.set(collection, {
          version: head.version,
          generation: head.version,
          invalidated: true,
        })
      return
    }
    valid(keys && records)
    const { key, version } = head
    // A corrupt snapshot can be replaced only while the same version is live.
    const state: Observed = { version, generation: '' }
    let manifest: string
    try {
      valid(typeof version === 'string' && key instanceof CryptoKey && !key.extractable)
      manifest = await decrypt(key, associated(collection, 'head', version), head)
    } finally {
      if (!refresh && !operation.aborted) observed.set(collection, state)
    }
    operation.throwIfAborted()
    const { metadata, slots, generation } = JSON.parse(manifest) as {
      metadata: Record<string, unknown>
      slots: string[]
      generation: string
    }
    valid(typeof generation === 'string')
    state.generation = generation
    const sealed = records.result
    valid(
      Array.isArray(slots) &&
        slots.length === sealed.length &&
        new Set(slots).size === slots.length,
    )
    const modified = header(collection, metadata, slots.length)
    state.modified = modified
    let remaining = maxBytes - head.ciphertext.byteLength + tagBytes
    for (const row of sealed) {
      valid(row.ciphertext instanceof ArrayBuffer && row.ciphertext.byteLength >= tagBytes)
      remaining -= row.ciphertext.byteLength - tagBytes
      valid(remaining >= 0)
    }

    // Both requests share the same transaction and primary-key order.
    const positions = new Map(
      keys.result.map((key, i) => {
        valid(Array.isArray(key) && key.length === 4 && key[2] === 1 && typeof key[3] === 'string')
        return [key[3], i]
      }),
    )
    const items = new Map<string, Item>()
    const values = await parallel(slots, operation, async (slot) => {
      valid(positions.has(slot))
      const entry = sealed[positions.get(slot)!]!
      const json = await decrypt(key, associated(collection, 'row', slot), entry)
      const record = storedRecord(JSON.parse(json), modified)
      valid(!items.has(record.id))
      items.set(record.id, {
        slot,
        record: { ...record },
        size: entry.ciphertext.byteLength - tagBytes,
      })
      return record
    })
    await access(collection, operation, 'readonly', (_rows, _prefix, current) => {
      valid(current?.version === version)
    })
    state.index = { key, manifest, items }
    return { state, snapshot: { ...metadata, records: values } }
  }

  async function write(collection: string, snapshot: unknown, operation: AbortSignal) {
    valid(snapshot && typeof snapshot === 'object')
    const { records, ...metadata } = snapshot as Record<string, unknown>
    valid(Array.isArray(records))
    const modified = header(collection, metadata, records.length)
    let previous = observed.get(collection)
    if (
      previous?.modified !== undefined &&
      (modified < previous.modified || (previous.invalidated && modified === previous.modified))
    )
      return
    if (conflicts.has(collection)) {
      // Never replay the losing write. A subsequent, strictly newer snapshot
      // can reuse a verified winner, but cannot cross an invalidation.
      const current = (await load(collection, operation, true))?.state
      if (
        !current ||
        current.generation !== (previous?.generation ?? '') ||
        current.modified === undefined ||
        modified <= current.modified
      )
        return
      previous = current
    }
    const old = previous?.index
    const generation = previous?.generation ?? ''
    const items = new Map<string, Item>()
    const changed: { slot: string; json: string }[] = []
    let remaining = maxBytes
    for (const value of records) {
      const record = storedRecord(value, modified)
      const { id, payload, modified: time, sortindex } = record
      valid(!items.has(id))
      let item = old?.items.get(id)
      if (
        !item ||
        item.record.payload !== payload ||
        item.record.modified !== time ||
        item.record.sortindex !== sortindex
      ) {
        const json = JSON.stringify(record)
        const slot = crypto.randomUUID()
        item = { slot, record, size: text.encode(json).byteLength }
        changed.push({ slot, json })
      }
      remaining -= item.size
      valid(remaining >= 0)
      items.set(id, item)
    }
    const slots = [...items.values()].map((item) => item.slot)
    const manifest = JSON.stringify({ generation, metadata, slots })
    if (old?.manifest === manifest) return
    valid(manifest.length <= remaining && text.encode(manifest).byteLength <= remaining)
    const key =
      old?.key ??
      (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ]))
    const version = crypto.randomUUID()
    const encrypted = await parallel(changed, operation, async ({ slot, json }) => ({
      slot,
      value: await seal(key, associated(collection, 'row', slot), json),
    }))
    const head = await seal(key, associated(collection, 'head', version), manifest)
    // All crypto completes before starting the atomic compare-and-swap.
    await access(collection, operation, 'readwrite', (rows, prefix, current) => {
      if (current?.version !== previous?.version) {
        conflicts.add(collection)
        throw Error('Cache changed')
      }
      if (old) {
        for (const [id, item] of old.items)
          if (items.get(id) !== item) rows.delete([...prefix, 1, item.slot])
      } else {
        rows.delete(IDBKeyRange.bound(prefix, [...prefix, []], false, true))
      }
      for (const { slot, value } of encrypted) rows.add(value, [...prefix, 1, slot])
      rows.put({ ...head, version, key }, [...prefix, 0])
    })
    conflicts.delete(collection)
    observed.set(collection, { version, generation, modified, index: { key, manifest, items } })
  }

  async function invalidate(collection: string, operation: AbortSignal) {
    const previous = observed.get(collection)
    if (!previous) return
    const version = crypto.randomUUID()
    await access(collection, operation, 'readwrite', (rows, prefix, current) => {
      if (current?.version !== previous.version || (current && !previous.version)) {
        conflicts.add(collection)
        throw Error('Cache changed')
      }
      rows.delete(IDBKeyRange.bound(prefix, [...prefix, []], false, true))
      // An absent head would allow an older, initially empty tab to publish.
      // Keep only a random fence; the device key and all ciphertext are gone.
      rows.put({ version, invalidated: true } satisfies Marker, [...prefix, 0])
    })
    conflicts.delete(collection)
    observed.set(collection, {
      version,
      generation: version,
      modified: previous.modified,
      invalidated: true,
    })
  }

  // Staged enrollment and refreshes can overlap. Keep one ordered stream
  // per collection without letting a failed operation poison later attempts.
  function enqueue<T>(
    collection: string,
    caller: AbortSignal | undefined,
    work: (operation: AbortSignal) => Promise<T>,
  ) {
    const lifetime = caller ? AbortSignal.any([signal, caller]) : signal
    const previous = pending.get(collection)
    // Let cleanup run even if an earlier write uses its entire timeout.
    const run = () => optional(lifetime, work)
    const task = previous ? previous.then(run) : run()
    pending.set(collection, task)
    return task.finally(() => {
      if (pending.get(collection) === task) pending.delete(collection)
    })
  }
  return {
    read: (collection, caller) =>
      enqueue(
        collection,
        caller,
        async (operation) => (await load(collection, operation))?.snapshot,
      ),
    write: (collection, snapshot, caller) =>
      enqueue(collection, caller, (operation) => write(collection, snapshot, operation)),
    invalidate: (collection, caller) =>
      enqueue(collection, caller, (operation) => invalidate(collection, operation)),
  }
}
