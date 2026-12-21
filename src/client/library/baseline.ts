import { maxBytes } from './limits.ts'
import { SyncConflictError, type SyncRequest } from '../../../packages/client/storage.ts'
import type { ImportedRecoveryKey, Snapshot, StoredRecord } from '../../../packages/client/types.ts'
import type { LibraryCache } from '../library-cache.ts'
import { observeLocal, snapshotVersion, type LibraryRecords } from './local.ts'

type Collection = keyof LibraryRecords
interface Baseline<T> {
  readonly collection: Collection
  readonly modified: number
  readonly crypto?: number
  readonly meta?: number
  readonly records: ReadonlyMap<string, T>
}

type Scan<T> = { records: Map<string, T>; unreadable: number }

// Drop the entire optional copy once the payloads alone exceed the persistent
// cache budget. Continue streaming and decoding arbitrarily large collections.
class Capture {
  rows: Map<string, StoredRecord> | undefined = new Map()
  private remaining = maxBytes

  add(records: Iterable<StoredRecord>) {
    if (!this.rows) return
    for (const row of records) {
      if (this.rows.has(row.id)) continue
      this.remaining -= row.payload.length
      if (this.remaining < 0) {
        this.rows = undefined
        break
      }
      this.rows.set(row.id, row)
    }
  }
}

// Only live, revision-pinned pages may feed the edit cache or delta probe.
export class LibraryPages {
  keys?: StoredRecord
  capture?: Capture
  private revision?: string
  private inRange = true
  constructor(
    private readonly request: SyncRequest,
    readonly root: ImportedRecoveryKey,
  ) {}

  async page(
    snapshot: Pick<Snapshot, 'page' | 'revision' | 'collections'>,
    name: string,
    query: Parameters<Snapshot['page']>[1],
  ) {
    const page = await snapshot.page(name, query)
    if (query?.after !== undefined) {
      this.revision = snapshot.revision
      const current = snapshot.collections.get(name)!
      for (const row of page.items)
        if (row.modified <= query.after || row.modified > current) this.inRange = false
    }
    this.capture?.add(page.items)
    return page
  }

  // The D distinct live rows newer than `after` must occupy the first D
  // positions. Independently check position D (zero-based) WITHOUT newer:
  // any omitted update, even one tied with its siblings, is still ahead of
  // the first old row. A delta covering the entire live set needs no probe.
  async complete(
    name: Collection,
    after: number,
    size: number,
    count: number,
    signal: AbortSignal,
  ) {
    if (!this.inRange || !this.revision || size > count) return false
    if (size === count) return true
    const query = new URLSearchParams({
      revision: this.revision,
      full: '1',
      sort: 'newest',
      offset: String(size),
      limit: '1',
    })
    const response = await this.request(`/storage/${name}?${query}`, {
      method: 'GET',
      cache: 'no-store',
      signal,
    })
    signal.throwIfAborted()
    if (response.status === 412) throw new SyncConflictError()
    if (response.status !== 200) throw Error('Could not verify Sync changes')
    const rows: unknown = await response.json().catch(() => undefined)
    signal.throwIfAborted()
    return (
      Array.isArray(rows) &&
      rows.length === 1 &&
      timestamp(rows[0]?.modified) &&
      rows[0].modified <= after
    )
  }
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

// Never promote a preview to write authority. The new snapshot supplies
// the keys, dependencies, count and revision for every verified result.
export function mountedReader<C extends Collection>(
  collection: C,
  signal: AbortSignal,
  cache?: LibraryCache,
) {
  type T = LibraryRecords[C]
  let previous: Baseline<T> | undefined
  let keyPayload: string | undefined
  let ciphertext: Map<string, StoredRecord> | undefined
  let observing: Promise<void> | undefined
  let restore: NonNullable<Awaited<ReturnType<typeof observeLocal<C>>>>['restore'] | undefined
  let currentHead: (() => boolean) | undefined
  let generation = 0
  async function beforeOpen() {
    signal.throwIfAborted()
    if (!cache) return
    observing ??= observeLocal(cache, signal, collection).then((local) => {
      currentHead = local?.current
      restore = local?.restore
    })
    await observing
    signal.throwIfAborted()
  }
  function clear() {
    generation++
    previous = ciphertext = undefined
    keyPayload = undefined
    restore = undefined
  }
  signal.addEventListener('abort', clear, { once: true })
  async function invalidate() {
    signal.throwIfAborted()
    clear()
    await dropSnapshot()
  }
  async function dropSnapshot() {
    if (!cache?.invalidate || !currentHead?.()) return
    try {
      signal.throwIfAborted()
      // The cache fences this operation against already enqueued writes.
      // Complete it before a newly opened view can read the prior snapshot.
      await cache.invalidate(collection)
    } catch {
      // An unavailable cache cannot prevent showing the live result.
    }
    signal.throwIfAborted()
  }
  async function read(
    times: ReadonlyMap<string, number>,
    count: number | undefined,
    pages: LibraryPages,
    scan: (after?: number) => Promise<Scan<T>>,
    incomplete: () => Error,
  ) {
    signal.throwIfAborted()
    const keys = pages.keys
    if (!times.has(collection) || count === 0) await invalidate()
    const restorable =
      keys && count !== undefined && count > 0 && times.has('crypto') && times.has(collection)
    const persist = cache && currentHead?.() && restorable
    if (previous && keyPayload !== keys?.payload) clear()
    const started = generation
    function current() {
      signal.throwIfAborted()
      if (started !== generation) throw new DOMException('Superseded library read', 'AbortError')
    }
    if (restore && restorable) {
      const saved = await restore(pages.root)
      current()
      if (saved && saved.keys.payload === keys.payload && saved.keys.modified === keys.modified) {
        previous = {
          collection,
          modified: saved.modified,
          crypto: saved.crypto,
          meta: saved.meta,
          records: saved.rows,
        }
        ciphertext = saved.ciphertext
      }
    }
    keyPayload = keys?.payload
    restore = undefined
    let captured: Capture | undefined
    const result = await refresh(
      collection,
      times,
      count,
      previous,
      pages,
      async (after) => {
        if (persist) pages.capture = captured = new Capture()
        try {
          return await scan(after)
        } finally {
          pages.capture = undefined
        }
      },
      signal,
    )
    current()
    if (count !== undefined && result.records.size + result.unreadable !== count) {
      await invalidate()
      throw incomplete()
    }
    if (!times.has(collection) || count === 0) return result
    if (!result.baseline || !result.records.size) {
      await invalidate()
      return result
    }
    previous = result.baseline
    if (persist && captured && currentHead?.()) {
      if (!result.full && ciphertext) captured.add(ciphertext.values())
      ciphertext = captured.rows?.size === count ? captured.rows : undefined
      if (ciphertext) {
        // The cache owner serializes writes and fences them against revocation.
        // A slow or failed disk must not delay publication to the mounted view.
        const snapshot = {
          version: snapshotVersion,
          collection,
          modified: previous.modified,
          crypto: previous.crypto,
          meta: previous.meta ?? null,
          keys,
          hasZen: times.has('spaces'),
          count,
          records: [...ciphertext.values()],
        }
        // Enqueue synchronously: a later invalidate must always follow this
        // write, even if the storage operation itself hasn't finished.
        try {
          void cache.write(collection, snapshot).catch(() => {})
        } catch {
          // Persistence is optional.
        }
        current()
      } else {
        await dropSnapshot()
      }
    }
    return result
  }
  return { beforeOpen, read, invalidate }
}

// A scan is newest first, including tombstones. Never mutate the prior view:
// an aborted page or a 412 must leave the previous complete baseline intact.
async function refresh<T>(
  collection: Collection,
  times: ReadonlyMap<string, number>,
  count: number | undefined,
  previous: Baseline<T> | undefined,
  pages: LibraryPages,
  scan: (after?: number) => Promise<Scan<T>>,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const modified = times.get(collection)
  const crypto = times.get('crypto')
  const meta = times.get('meta')
  const compatible =
    previous?.collection === collection &&
    count !== undefined &&
    count >= previous.records.size &&
    modified !== undefined &&
    modified >= previous.modified &&
    crypto === previous.crypto &&
    meta === previous.meta

  if (compatible && modified === previous.modified && count === previous.records.size)
    return { records: previous.records, unreadable: 0, baseline: previous, full: false }

  let full = !compatible || modified === previous.modified
  let data = await scan(full ? undefined : previous?.modified)
  signal.throwIfAborted()
  if (!full && previous) {
    const changed = data.records.size
    // Physical removals and TTL expiry have no tombstone. Even if a new
    // record replaced a removed one, the union will exceed the live count.
    if (!data.unreadable)
      for (const [id, row] of previous.records) if (!data.records.has(id)) data.records.set(id, row)
    if (
      data.unreadable ||
      data.records.size !== count ||
      !(await pages.complete(collection, previous.modified, changed, count, signal))
    ) {
      full = true
      data = await scan()
      signal.throwIfAborted()
    }
  }
  const { records, unreadable } = data
  const baseline =
    !unreadable && modified !== undefined && count !== undefined
      ? { collection, modified, crypto, meta, records }
      : undefined
  return { records, unreadable, baseline, full }
}
