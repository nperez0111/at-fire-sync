import * as v from 'valibot'
import { check, json, parse } from '../core/validation.ts'
import { checkRef } from './chunks.ts'
import { item, maxPayloadBytes, recordId, timestamp, type Item } from './snapshot.ts'
import type { ChunkIO, Stats } from './tree.ts'

export const chunkBytes = 48000
export type Key = [number, string]
export type Page = Stats & { first: Key; length: number; chunks: string[]; expires?: number }

export function compareId(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}

export function compare(a: Key, b: Key) {
  return a[0] - b[0] || compareId(a[1], b[1])
}

export function key(row: Item): Key {
  return [row.modified, row.id]
}

export function validKey(k: Key) {
  return Array.isArray(k) && k.length === 2 && v.is(timestamp, k[0]) && v.is(recordId, k[1])
}

export function validatePage(last: Key, page: Page) {
  check(validKey(last) && page && validKey(page.first), 503)
  const { first, count, bytes, length, chunks, expires } = page
  check(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(bytes) && bytes >= 0, 503)
  check(count === 1 ? compare(first, last) === 0 : compare(first, last) < 0, 503)
  check(Number.isSafeInteger(length) && length >= bytes + count * 32, 503)
  // JSON can expand a single control character to six ASCII bytes.
  check(length <= chunkBytes || (count === 1 && length <= 6 * maxPayloadBytes + 512), 503)
  check(Array.isArray(chunks) && chunks.length === Math.ceil(length / chunkBytes), 503)
  chunks.forEach(checkRef)
  check(expires === undefined || v.is(timestamp, expires), 503)
}

// If every row has a TTL, scans can bypass the entire page after its last expiry.
function totals(rows: Item[]) {
  let bytes = 0,
    expires: number | undefined = 0
  for (const row of rows) {
    bytes += Buffer.byteLength(row.payload)
    if (row.expires === undefined) expires = undefined
    else if (expires !== undefined) expires = Math.max(expires, row.expires)
  }
  return { bytes, expires }
}

export async function readPage(io: ChunkIO, last: Key, page: Page): Promise<Item[]> {
  const parts = await Promise.all(page.chunks.map((ref) => io.get(ref)))
  for (const [i, part] of parts.entries())
    check(part.length === Math.min(chunkBytes, page.length - i * chunkBytes), 503)
  const raw = Buffer.concat(parts)
  const text = raw.toString()
  check(Buffer.from(text).equals(raw), 503)
  const rows = parse(json, text, 503)
  check(v.is(v.array(item), rows) && rows.length === page.count, 503)
  check(
    compare(key(rows[0]), page.first) === 0 && compare(key(rows[rows.length - 1]), last) === 0,
    503,
  )
  for (let i = 1; i < rows.length; i++) check(compare(key(rows[i - 1]), key(rows[i])) < 0, 503)
  const { bytes, expires } = totals(rows)
  check(bytes === page.bytes && expires === page.expires, 503)
  return rows
}

// Pack each changed run independently. Oversized records own one logical page,
// split on byte boundaries so even a multi-byte code point may span chunks.
export function* pack(io: ChunkIO, rows: Item[]): Generator<[Key, Page]> {
  rows.sort((a, b) => compare(key(a), key(b)))
  let fields: string[] = [],
    length = 2
  function flush(end: number): [Key, Page] {
    const raw = Buffer.from('[' + fields.join(',') + ']')
    const chunks: string[] = []
    for (let i = 0; i < length; i += chunkBytes)
      chunks.push(io.put(raw.subarray(i, i + chunkBytes)))
    const run = rows.slice(end - fields.length, end)
    const page = { first: key(run[0]), ...totals(run), count: run.length, length, chunks }
    fields = []
    length = 2
    return [key(rows[end - 1]), page]
  }
  for (const [i, row] of rows.entries()) {
    const field = JSON.stringify(row)
    const size = Buffer.byteLength(field)
    if (fields.length && length + size + 1 > chunkBytes) yield flush(i)
    length += size + (fields.length ? 1 : 0)
    fields.push(field)
  }
  if (fields.length) yield flush(rows.length)
}
