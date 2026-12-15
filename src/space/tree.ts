import * as v from 'valibot'
import { check, Failure, jsonObject } from '../core/validation.ts'
import { chunkBytes } from './chunks.ts'

export type Stats = { count: number; bytes: number }
export type Root<K, V> = { inline: [K, V][] } | { ref: string; height: number }
export interface ChunkIO {
  checkRef?(ref: string): void
  get(ref: string): Promise<Buffer>
  put(raw: Buffer): string
  retire(ref: string): void
}

type Range<K> = { gt?: K; gte?: K; lt?: K; lte?: K; reverse?: boolean }
// Height 1 contains pairs. Higher levels store inclusive child bounds and totals.
type Link<K> = [min: K, max: K, ref: string, count: number, bytes: number]
type Row<K, V> = [K, V] | Link<K>
type Page<K, V> = { height: number; rows: Row<K, V>[] }
type Change<K, V> = [K, V | null]
const target = 28000
const maxHeight = 32

function add(total: Stats, part: Stats) {
  for (const field of ['count', 'bytes'] as const) {
    check(Number.isSafeInteger(part[field]) && part[field] >= 0, 503)
    total[field] += part[field]
    check(Number.isSafeInteger(total[field]), 503)
  }
}

function last<K, V>(row: Row<K, V>) {
  return row.length === 2 ? row[0] : row[1]
}

// Account for the JSON envelope, commas and UTF-8 before writing any chunk.
// Spread the remainder across pages rather than leaving a tiny final page.
function split<K, V>({ height, rows }: Page<K, V>): Page<K, V>[] {
  const overhead = JSON.stringify([height, []]).length - 1
  const sizes = rows.map((row) => Buffer.byteLength(JSON.stringify(row)) + 1)
  let remaining = sizes.reduce((a, b) => a + b, 0)
  const pages: Page<K, V>[] = []
  for (let start = 0; start < rows.length;) {
    // Leave room for incremental growth before splitting a packed page again.
    const goal =
      remaining + overhead <= 32000
        ? remaining
        : remaining / Math.max(2, Math.round(remaining / target))
    let end = start,
      size = 0
    do {
      size += sizes[end++]
    } while (
      end < rows.length &&
      size + sizes[end] / 2 <= goal &&
      size + sizes[end] + overhead <= chunkBytes
    )
    check(size + overhead <= chunkBytes, 503)
    pages.push({ height, rows: rows.slice(start, end) })
    start = end
    remaining -= size
  }
  return pages
}

export class Tree<K, V> {
  readonly inline?: Stats & { rows: [K, V][] }
  private readonly io: ChunkIO
  private readonly root: Root<K, V>
  private readonly compare: (a: K, b: K) => number
  private readonly measure: (value: V) => Stats
  private readonly validate: (key: K, value: V) => void
  private readonly inlineBytes: number

  constructor(
    io: ChunkIO,
    root: Root<K, V>,
    compare: (a: K, b: K) => number,
    measure: (value: V) => Stats,
    validate: (key: K, value: V) => void,
    inlineBytes = 2048,
  ) {
    this.io = io
    this.root = root
    this.compare = compare
    this.measure = measure
    this.validate = validate
    this.inlineBytes = inlineBytes
    check(v.is(jsonObject, root), 503)
    if ('inline' in root) {
      const rows = root.inline
      check(Object.keys(root).length === 1 && Array.isArray(rows), 503)
      check(!rows.length || Buffer.byteLength(JSON.stringify(rows)) <= inlineBytes, 503)
      this.inline = { rows, ...this.inspect({ height: 1, rows }) }
    } else {
      check(
        Object.keys(root).length === 2 &&
          typeof root.ref === 'string' &&
          root.ref &&
          Number.isInteger(root.height) &&
          root.height >= 1 &&
          root.height <= maxHeight,
        503,
      )
      io.checkRef?.(root.ref)
    }
  }

  private inspect({ height, rows }: Page<K, V>) {
    const total = { count: 0, bytes: 0 }
    const refs = new Set<string>()
    for (const [i, row] of rows.entries()) {
      check(Array.isArray(row) && row.length === (height === 1 ? 2 : 5), 503)
      if (row.length === 2) {
        check(row[1] != null, 503)
        this.validate(row[0], row[1])
        add(total, this.measure(row[1]))
      } else {
        const [min, max, ref, count, bytes] = row
        check(typeof ref === 'string' && ref && !refs.has(ref) && this.compare(min, max) <= 0, 503)
        this.io.checkRef?.(ref)
        refs.add(ref)
        add(total, { count, bytes })
      }
      if (i) check(this.compare(last(rows[i - 1]), row[0]) < 0, 503)
    }
    return total
  }

  private async read(ref: string, height: number, link?: Link<K>): Promise<Page<K, V>> {
    const raw = await this.io.get(ref)
    check(raw.length <= chunkBytes, 503)
    try {
      const text = raw.toString()
      check(Buffer.from(text).equals(raw), 503)
      const data = JSON.parse(text)
      check(Array.isArray(data) && data.length === 2 && data[0] === height, 503)
      const rows: Row<K, V>[] = data[1]
      check(Array.isArray(rows) && rows.length, 503)
      const page = { height, rows }
      const stats = this.inspect(page)
      if (link) {
        check(
          this.compare(link[0], rows[0][0]) === 0 &&
            this.compare(link[1], last(rows.at(-1)!)) === 0 &&
            link[3] === stats.count &&
            link[4] === stats.bytes,
          503,
        )
      }
      return page
    } catch {
      throw new Failure(503)
    }
  }

  private async top(): Promise<Page<K, V>> {
    return 'inline' in this.root
      ? { height: 1, rows: this.root.inline }
      : this.read(this.root.ref, this.root.height)
  }

  async get(key: K): Promise<[K, V] | undefined> {
    for await (const row of this.scan({ gte: key, lte: key })) return row
  }

  async seekGE(key: K): Promise<[K, V] | undefined> {
    for await (const row of this.scan({ gte: key })) return row
  }

  async *scan(range: Range<K> = {}): AsyncGenerator<[K, V]> {
    yield* this.visit(await this.top(), range)
  }

  private async *visit({ height, rows }: Page<K, V>, range: Range<K>): AsyncGenerator<[K, V]> {
    const { gt, gte, lt, lte, reverse } = range
    for (let i = 0; i < rows.length; i++) {
      const row = rows[reverse ? rows.length - 1 - i : i]
      if (
        (gt !== undefined && this.compare(last(row), gt) <= 0) ||
        (gte !== undefined && this.compare(last(row), gte) < 0) ||
        (lt !== undefined && this.compare(row[0], lt) >= 0) ||
        (lte !== undefined && this.compare(row[0], lte) > 0)
      )
        continue
      if (row.length === 2) yield row
      else yield* this.visit(await this.read(row[2], height - 1, row), range)
    }
  }

  async prefix(key: K): Promise<Stats> {
    const total = { count: 0, bytes: 0 }
    let page = await this.top()
    descend: while (true) {
      for (const row of page.rows) {
        if (this.compare(row[0], key) > 0) break
        if (row.length === 2) add(total, this.measure(row[1]))
        else if (this.compare(row[1], key) <= 0) add(total, { count: row[3], bytes: row[4] })
        else {
          page = await this.read(row[2], page.height - 1, row)
          continue descend
        }
      }
      return total
    }
  }

  async *refs(): AsyncGenerator<string> {
    if ('ref' in this.root) yield* this.walk(this.root.ref, this.root.height)
  }

  private async *walk(ref: string, height: number, link?: Link<K>): AsyncGenerator<string> {
    const { rows } = await this.read(ref, height, link)
    yield ref
    for (const row of rows) if (row.length === 5) yield* this.walk(row[2], height - 1, row)
  }

  private store(page: Page<K, V>): Link<K> {
    const { height, rows } = page
    const { count, bytes } = this.inspect(page)
    const raw = Buffer.from(JSON.stringify([height, rows]))
    check(raw.length <= chunkBytes, 503)
    return [rows[0][0], last(rows.at(-1)!), this.io.put(raw), count, bytes]
  }

  private merge(rows: [K, V][], changes: Change<K, V>[]) {
    const result: [K, V][] = []
    let i = 0
    for (const [key, value] of changes) {
      while (i < rows.length && this.compare(rows[i][0], key) < 0) result.push(rows[i++])
      if (i < rows.length && this.compare(rows[i][0], key) === 0) i++
      if (value !== null) result.push([key, value])
    }
    return result.concat(rows.slice(i))
  }

  // Keep rewritten children in memory until sibling redistribution is complete.
  // Unaffected links pass straight through, except beside an underfull page.
  private async rewrite(
    page: Page<K, V>,
    changes: Change<K, V>[],
    retired: string[],
  ): Promise<Page<K, V>> {
    const { height, rows } = page
    if (height === 1) return { height, rows: this.merge(rows as [K, V][], changes) }
    const links = rows as Link<K>[]
    const children: (Link<K> | Page<K, V>)[] = []
    const open = async (item: Link<K> | Page<K, V>) => {
      if (!Array.isArray(item)) return item
      retired.push(item[2])
      return this.read(item[2], height - 1, item)
    }
    let start = 0
    for (const [i, link] of links.entries()) {
      let end = start
      while (
        end < changes.length &&
        (i + 1 === links.length || this.compare(changes[end][0], links[i + 1][0]) < 0)
      )
        end++
      if (start === end) children.push(link)
      else {
        const child = await this.rewrite(await open(link), changes.slice(start, end), retired)
        for (const part of split(child)) children.push(part)
      }
      start = end
    }
    // Let a lone survivor bubble up without writing temporary unary roots.
    // Restore the level only if another subtree survives alongside it.
    if (children.length === 1 && !Array.isArray(children[0])) return children[0]
    for (let i = 0; i < children.length; i++) {
      let child = children[i]
      if (Array.isArray(child)) continue
      while (child.height < height - 1) {
        child = { height: child.height + 1, rows: [this.store(child)] }
      }
      children[i] = child
    }
    for (let i = 0; i < children.length && children.length > 1; i++) {
      const child = children[i]
      if (Array.isArray(child) || Buffer.byteLength(JSON.stringify(child.rows)) >= target / 3)
        continue
      const pos = Math.min(i, children.length - 2)
      const left = await open(children[pos])
      const right = await open(children[pos + 1])
      const parts = split({ height: height - 1, rows: left.rows.concat(right.rows) })
      children.splice(pos, 2, ...parts)
      if (parts.length === 1) i = pos - 1
    }
    if (children.length === 1 && !Array.isArray(children[0])) return children[0]
    return {
      height,
      rows: children.map((child) => (Array.isArray(child) ? child : this.store(child))),
    }
  }

  async edit(changes: Change<K, V>[]): Promise<Root<K, V>> {
    if (!changes.length) return this.root
    const sorted = changes.slice().sort(([a], [b]) => this.compare(a, b))
    const batch = sorted.filter(
      ([key], i) => i + 1 === sorted.length || this.compare(key, sorted[i + 1][0]) !== 0,
    )
    const retired = 'ref' in this.root ? [this.root.ref] : []
    let page = await this.rewrite(await this.top(), batch, retired)
    while (page.height > 1 && page.rows.length === 1) {
      const link = page.rows[0] as Link<K>
      retired.push(link[2])
      page = await this.read(link[2], page.height - 1, link)
    }
    let root: Root<K, V>
    if (!page.rows.length) root = { inline: [] }
    else if (
      page.height === 1 &&
      Buffer.byteLength(JSON.stringify(page.rows)) <= this.inlineBytes
    ) {
      this.inspect(page)
      root = { inline: page.rows as [K, V][] }
    } else {
      let pages = split(page)
      while (pages.length > 1) {
        check(page.height < maxHeight, 503)
        page = { height: page.height + 1, rows: pages.map((part) => this.store(part)) }
        pages = split(page)
        check(pages.length < page.rows.length, 503)
      }
      root = { ref: this.store(pages[0])[2], height: page.height }
    }
    for (const ref of retired) this.io.retire(ref)
    return root
  }
}
