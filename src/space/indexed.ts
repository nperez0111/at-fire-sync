import * as v from 'valibot'
import { check } from '../core/validation.ts'
import { directory, type Descriptor } from './directory.ts'
import { chunkBytes } from './chunks.ts'
import { compare, key, pack, readPage, type Key, type Page } from './pages.ts'
import { item, timestamp, type Item } from './snapshot.ts'
import type { ChunkIO, Stats } from './tree.ts'

export { validateDescriptor, type Descriptor } from './directory.ts'

// Record ids consist entirely of printable ASCII.
const afterIds = '\x7f'
type Run = { last: Key; page: Page; wanted: Key[]; additions: Item[] }
type Bounds = { newer?: number; older?: number; reverse?: boolean; limit?: number; offset?: number }
const slots = 6

// Keep workers supplied without creating an unbounded queue of pending lookups.
async function parallel<T>(values: Iterable<T>, visit: (value: T) => Promise<void>) {
  const iterator = values[Symbol.iterator]()
  let stopped = false
  async function worker() {
    while (!stopped) {
      const step = iterator.next()
      if (step.done) return
      await visit(step.value)
    }
  }
  try {
    await Promise.all(Array.from({ length: slots }, worker))
  } finally {
    stopped = true
  }
}

export class IndexedCollection {
  private allLive = false
  private readonly io: ChunkIO
  private readonly descriptor: Descriptor
  private readonly time: number
  private readonly trees: ReturnType<typeof directory>

  constructor(io: ChunkIO, descriptor: Descriptor | undefined, time: number) {
    this.io = io
    this.descriptor = descriptor ?? {
      count: 0,
      bytes: 0,
      modified: 0,
      ids: { inline: [] },
      pages: { inline: [] },
      expiry: { inline: [] },
    }
    this.time = time
    this.trees = directory(io, this.descriptor)
  }

  async stats(): Promise<Stats> {
    const { count, bytes } = this.descriptor
    if (this.time < 0) return { count, bytes }
    const expired = await this.trees.expiry.prefix([this.time, afterIds])
    this.allLive = expired.count === 0
    check(
      expired.count <= count &&
        expired.bytes <= bytes &&
        (expired.count < count || expired.bytes === bytes),
      503,
    )
    return { count: count - expired.count, bytes: bytes - expired.bytes }
  }

  private live(row: Item) {
    return row.expires === undefined || row.expires > this.time
  }

  // Resolve both sides of a mutation against the original immutable boundaries.
  // Group by last id (unique in the collection), loading each payload page once.
  private async locate(ids: Iterable<string>, additions: Item[] = []) {
    const runs = new Map<string, Run>()
    const append: Item[] = []
    if (!this.descriptor.count) return { runs, append: additions }
    function touch([last, page]: [Key, Page]) {
      let run = runs.get(last[1])
      if (!run) {
        run = { last, page, wanted: [], additions: [] }
        runs.set(last[1], run)
      }
      return run
    }
    const original = new Map<string, Run>()
    await parallel(ids, async (id) => {
      const found = await this.trees.ids.get(id)
      if (!found) return
      const k: Key = [found[1], id]
      const target = await this.trees.pages.seekGE(k)
      check(target && compare(target[1].first, k) <= 0, 503)
      const run = touch(target)
      run.wanted.push(k)
      if (additions.length) original.set(id, run)
    })
    let target: [Key, Page] | undefined
    for (const row of additions.sort((a, b) => compare(key(a), key(b)))) {
      const k = key(row)
      const prior = original.get(row.id)
      if (prior && compare(prior.page.first, k) <= 0 && compare(k, prior.last) <= 0) {
        prior.additions.push(row)
        continue
      }
      if (!append.length && k[0] <= this.descriptor.modified) {
        if (!target || compare(target[0], k) < 0) target = await this.trees.pages.seekGE(k)
        if (target) {
          touch(target).additions.push(row)
          continue
        }
      }
      append.push(row)
    }
    if (append.length) {
      for await (const tail of this.trees.pages.scan({ reverse: true })) {
        if (
          runs.has(tail[0][1]) ||
          tail[1].length + Buffer.byteLength(JSON.stringify(append[0])) + 1 <= chunkBytes
        ) {
          const run = touch(tail)
          run.additions = run.additions.concat(append)
          append.length = 0
        }
        break
      }
    }
    return { runs, append }
  }

  private async load(run: Run) {
    const rows = await readPage(this.io, run.last, run.page)
    const byId = new Map(rows.map((row) => [row.id, row]))
    check(byId.size === rows.length && run.last[0] <= this.descriptor.modified, 503)
    for (const [modified, id] of run.wanted) check(byId.get(id)?.modified === modified, 503)
    return byId
  }

  async getMany(ids: string[]) {
    const result = new Map<string, Item>()
    const { runs } = await this.locate(new Set(ids))
    await parallel(runs.values(), async (run) => {
      const rows = await this.load(run)
      for (const [, id] of run.wanted) {
        const row = rows.get(id)!
        if (this.live(row)) result.set(id, row)
      }
    })
    return result
  }

  private async *matchingPages(
    newer: number,
    older: number,
    reverse: boolean,
  ): AsyncGenerator<[Key, Page]> {
    if (newer >= older || newer >= this.descriptor.modified) return
    const { pages } = this.trees
    // Include the one possible straddler even when its last key is past older.
    const lte =
      reverse && older <= this.descriptor.modified
        ? (await pages.seekGE([older, '']))?.[0]
        : undefined
    let previous: Key | undefined
    for await (const [last, page] of pages.scan({ gt: [newer, afterIds], lte, reverse })) {
      check(last[0] <= this.descriptor.modified, 503)
      if (previous)
        check(reverse ? compare(last, previous) < 0 : compare(previous, page.first) < 0, 503)
      previous = reverse ? page.first : last
      if (page.first[0] >= older) {
        if (!reverse) break
        continue
      }
      if (page.expires === undefined || page.expires > this.time) yield [last, page]
      if (!reverse && last[0] >= older) break
    }
  }

  // Limit is a read-ahead hint: offsets, sorting and the extra continuation
  // record belong to the caller. Pending pages contribute at most page.count
  // matches. Replace that estimate with the actual live matches as we consume.
  async *scan({
    newer = -1,
    older = Infinity,
    reverse = false,
    limit = Infinity,
    offset = 0,
  }: Bounds = {}) {
    const source = this.matchingPages(newer, older, reverse)
    const pending: Promise<Item[]>[] = []
    let width = offset > 0 || newer >= 0 || older < Infinity ? 1 : slots
    let covered = 0
    try {
      while (true) {
        while (pending.length < width && (!pending.length || covered < limit + offset)) {
          const entry = await source.next()
          if (entry.done) break
          // Only count whole, in-range pages before the first outstanding read.
          // A mixed TTL page's count includes dead rows, so require live totals.
          const [last, page] = entry.value
          if (
            !pending.length &&
            this.allLive &&
            page.count <= offset &&
            page.first[0] > newer &&
            last[0] < older
          ) {
            offset -= page.count
            continue
          }
          const request = readPage(this.io, ...entry.value)
          covered += entry.value[1].count
          // A later read can fail before the consumer reaches it, or the
          // consumer can stop early. Observe it now and propagate in order.
          void request.catch(() => {})
          pending.push(request)
        }
        if (!pending.length) return
        const rows = await pending.shift()!
        covered -= rows.length
        if (reverse) rows.reverse()
        for (const row of rows) {
          if (row.modified <= newer || row.modified >= older || !this.live(row)) continue
          if (offset > 0) {
            offset--
            continue
          }
          covered++
          yield row
        }
        width = slots
      }
    } finally {
      await Promise.allSettled(pending)
      await source.return(undefined)
    }
  }

  async edit(rows: Map<string, Item | null>, modified: number): Promise<Descriptor> {
    check(v.is(timestamp, modified), 503)
    const changes = new Map(rows)
    const additions: Item[] = []
    for (const [id, row] of changes) {
      if (row === null) continue
      check(v.is(item, row) && row.id === id && row.modified <= modified, 503)
      if (this.live(row)) additions.push(row)
      else changes.set(id, null)
    }

    // Reclaim at most one extra expired record per edit. A large expiry wave
    // never turns a point mutation into a sweep across unrelated pages.
    let cleanup: Key | undefined
    if (this.time >= 0) {
      for await (const [k] of this.trees.expiry.scan({ lte: [this.time, afterIds] })) {
        if (!changes.has(k[1])) {
          cleanup = k
          changes.set(k[1], null)
        }
        break
      }
    }
    const { runs, append } = await this.locate(changes.keys(), additions)
    const ids: [string, number | null][] = []
    const pages: [Key, Page | null][] = []
    const expiry: [Key, number | null][] = []
    let { count, bytes } = this.descriptor
    const existing = new Set<string>()
    await parallel(runs.values(), async (run) => {
      const original = await this.load(run)
      for (const [, id] of run.wanted) {
        existing.add(id)
        const row = original.get(id)!
        if (cleanup && cleanup[1] === id) check(row.expires === cleanup[0], 503)
        original.delete(id)
        count--
        bytes -= Buffer.byteLength(row.payload)
        const next = changes.get(id)
        if (row.modified !== next?.modified) ids.push([id, next?.modified ?? null])
        if (row.expires !== undefined && row.expires !== next?.expires)
          expiry.push([[row.expires, id], null])
      }
      for (const ref of run.page.chunks) this.io.retire(ref)
      pages.push([run.last, null])
      for (const page of pack(this.io, [...original.values(), ...run.additions])) pages.push(page)
    })
    check(!cleanup || existing.has(cleanup[1]), 503)
    for (const page of pack(this.io, append)) pages.push(page)
    for (const row of additions) {
      count++
      const size = Buffer.byteLength(row.payload)
      bytes += size
      if (!existing.has(row.id)) ids.push([row.id, row.modified])
      if (row.expires !== undefined) expiry.push([[row.expires, row.id], size])
    }
    return {
      modified,
      count,
      bytes,
      ids: await this.trees.ids.edit(ids),
      pages: await this.trees.pages.edit(pages),
      expiry: await this.trees.expiry.edit(expiry),
    }
  }

  async *refs() {
    const { ids, pages, expiry } = this.trees
    yield* ids.refs()
    yield* expiry.refs()
    // Retirement may delete references immediately; keep the directory intact
    // until the final payload has been enumerated.
    for await (const [, page] of pages.scan()) yield* page.chunks
    yield* pages.refs()
  }
}
