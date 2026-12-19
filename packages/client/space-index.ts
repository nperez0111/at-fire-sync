import * as v from 'valibot'
import { integer, object, parse } from './validation.js'

export function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid Space snapshot')
}

export function json(raw: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
  } catch {
    throw new Error('Invalid Space JSON')
  }
}

export const ref = v.pipe(v.string(), v.regex(/^[\w-]{43}-[\w-]{22}$/))
export const name = v.pipe(v.string(), v.regex(/^[\w.-]{1,32}$/))
export const id = v.pipe(v.string(), v.regex(/^[ -~]{1,64}$/))
export const time = v.pipe(v.number(), v.minValue(0), v.maxValue(Number.MAX_SAFE_INTEGER / 100))
export const position = v.strictTuple([time, id])
export type Key = v.InferOutput<typeof position>
export type Load = (ref: string) => Promise<Uint8Array>
const utf8 = new TextEncoder()
const size = v.pipe(integer, v.minValue(0))
const payloadLimit = 262144
const chunkSize = 48000
const stats = { count: size, bytes: size }
type Stats = { count: number; bytes: number }
const page = v.strictObject({
  ...stats,
  first: position,
  length: size,
  chunks: v.array(ref),
  expires: v.optional(time),
})
type Page = v.InferOutput<typeof page>
const item = v.strictObject({
  id,
  modified: time,
  payload: v.string(),
  expires: v.optional(time),
  sortindex: v.optional(v.pipe(integer, v.minValue(-999999999), v.maxValue(999999999))),
})

function lexical(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}
export function compare(a: Key, b: Key) {
  return a[0] - b[0] || lexical(a[1], b[1])
}

type Link<K> = [K, K, string, number, number]
type Entry<K, V> = [K, V] | Link<K>
type Range<K> = { from?: K; to?: K; reverse?: boolean }

// Each root is either an inline leaf or a reference to [height, entries].
// Validate the full node and its parent bounds before exposing even one row.
function tree<K, V>(
  root: unknown,
  key: (value: unknown) => K,
  order: (a: K, b: K) => number,
  leaf: (k: K, value: unknown, previous?: K) => V,
  measure: (value: V) => Stats,
  verify?: (total: Stats) => void,
  inlineLimit = 1500,
) {
  function inspect(raw: unknown, height: number, parent?: Link<K>) {
    check(Array.isArray(raw))
    const rows: Entry<K, V>[] = []
    let previous: K | undefined
    let count = 0,
      bytes = 0
    const refs = new Set<string>()
    for (const row of raw) {
      check(Array.isArray(row) && row.length === (height === 1 ? 2 : 5))
      const start = key(row[0])
      check(previous === undefined || order(previous, start) < 0)
      if (height === 1) {
        const value = leaf(start, row[1], previous)
        const part = measure(value)
        count += part.count
        bytes += part.bytes
        rows.push([start, value])
        previous = start
      } else {
        const end = key(row[1])
        const child = parse(ref, row[2])
        check(order(start, end) <= 0 && !refs.has(child))
        refs.add(child)
        count += parse(size, row[3])
        bytes += parse(size, row[4])
        rows.push([start, end, child, row[3], row[4]])
        previous = end
      }
    }
    check(Number.isSafeInteger(count) && Number.isSafeInteger(bytes))
    if (parent) {
      check(
        previous !== undefined &&
          order(parent[0], rows[0][0]) === 0 &&
          order(parent[1], previous) === 0,
      )
      check(count === parent[3] && bytes === parent[4])
    } else verify?.({ count, bytes })
    return rows
  }

  const data = object(root)
  let inline: Entry<K, V>[] | undefined
  let top: { ref: string; height: number } | undefined
  if ('inline' in data) {
    check(Object.keys(data).length === 1 && Array.isArray(data.inline))
    check(utf8.encode(JSON.stringify(data.inline)).length <= inlineLimit)
    inline = inspect(data.inline, 1)
  } else {
    top = parse(
      v.strictObject({ ref, height: v.pipe(integer, v.minValue(1), v.maxValue(32)) }),
      data,
    )
  }
  // A batch can seek the same leaf for hundreds of IDs. Reuse its validated
  // rows only while the operation's bounded byte cache still owns the bytes.
  const parsed = new WeakMap<Uint8Array, { parent?: Link<K>; rows: Entry<K, V>[] }>()
  async function* scan(load: Load, range: Range<K> = {}): AsyncGenerator<[K, V]> {
    async function* visit(height: number, parent?: Link<K>): AsyncGenerator<[K, V]> {
      let rows = inline
      if (!rows) {
        const bytes = await load(parent ? parent[2] : top!.ref)
        const hit = parsed.get(bytes)
        if (hit && hit.parent === parent) rows = hit.rows
        else {
          const node = json(bytes)
          check(Array.isArray(node) && node.length === 2 && node[0] === height)
          rows = inspect(node[1], height, parent)
          check(rows.length)
          parsed.set(bytes, { parent, rows })
        }
      }
      for (let i = 0; i < rows.length; i++) {
        const row = rows[range.reverse ? rows.length - i - 1 : i]
        const last = row.length === 2 ? row[0] : row[1]
        if (range.from !== undefined && order(last, range.from) < 0) continue
        if (range.to !== undefined && order(row[0], range.to) > 0) continue
        if (row.length === 2) yield row
        else yield* visit(height - 1, row)
      }
    }
    yield* visit(top?.height ?? 1)
  }
  return scan
}

function directory(raw: unknown, clock: number) {
  const { modified, count, bytes, ids, pages, expiry } = parse(
    v.strictObject({
      ...stats,
      modified: time,
      ids: v.unknown(),
      pages: v.unknown(),
      expiry: v.unknown(),
    }),
    raw,
  )
  check(modified <= clock)
  const key = (k: unknown) => parse(position, k)
  // Expiry totals aren't needed for reads: payload rows carry absolute expiries.
  tree(
    expiry,
    key,
    compare,
    (_, n) => parse(v.pipe(size, v.maxValue(payloadLimit)), n),
    (bytes) => ({ count: 1, bytes }),
    (total) =>
      check(
        total.count <= count &&
          total.bytes <= bytes &&
          (total.count < count || total.bytes === bytes),
      ),
  )
  return {
    modified,
    count,
    bytes,
    ids: tree(
      ids,
      (k) => parse(id, k),
      lexical,
      (_, n) => {
        const t = parse(time, n)
        check(t <= modified)
        return t
      },
      () => ({ count: 1, bytes: 0 }),
      (total) => check(total.count === count && total.bytes === 0),
    ),
    pages: tree(
      pages,
      key,
      compare,
      (last, value, previous) => {
        const p = parse(page, value)
        check(p.count > 0 && last[0] <= modified && (!previous || compare(previous, p.first) < 0))
        check(p.count === 1 ? compare(p.first, last) === 0 : compare(p.first, last) < 0)
        check(
          p.length >= p.bytes + 32 * p.count && p.chunks.length === Math.ceil(p.length / chunkSize),
        )
        check(p.length <= chunkSize || (p.count === 1 && p.length <= 6 * payloadLimit + 512))
        return p
      },
      (p) => p,
      (total) => check(total.count === count && total.bytes === bytes),
    ),
  }
}
export type Directory = ReturnType<typeof directory>

export function catalog(raw: unknown, load: Load) {
  const { modified, collections } = parse(
    v.strictObject({ modified: time, collections: v.unknown() }),
    raw,
  )
  return tree(
    collections,
    (k) => parse(name, k),
    lexical,
    (_, d) => directory(d, modified),
    (d) => d,
    undefined,
    39872,
  )(load)
}

export async function readPage(load: Load, last: Key, p: Page) {
  const raw = new Uint8Array(p.length)
  for (const [i, ref] of p.chunks.entries()) {
    const part = await load(ref)
    check(part.length === Math.min(chunkSize, raw.length - i * chunkSize))
    raw.set(part, i * chunkSize)
  }
  const rows = parse(v.array(item), json(raw))
  check(rows.length === p.count)
  let bytes = 0,
    expires: number | undefined = 0
  let previous: Key | undefined
  const seen = new Set<string>()
  for (const row of rows) {
    const k: Key = [row.modified, row.id]
    check(!seen.has(row.id) && (previous ? compare(previous, k) < 0 : compare(p.first, k) === 0))
    seen.add(row.id)
    previous = k
    const length = utf8.encode(row.payload).length
    check(length <= payloadLimit)
    bytes += length
    if (row.expires === undefined) expires = undefined
    else if (expires !== undefined) expires = Math.max(expires, row.expires)
  }
  check(previous && compare(previous, last) === 0 && bytes === p.bytes && expires === p.expires)
  return rows
}
