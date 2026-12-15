import * as v from 'valibot'
import { check } from '../core/validation.ts'
import { timestamp, type Item, type Selection, type Collection } from './snapshot.ts'

export const chunkBytes = 48000
const natural = v.pipe(v.number(), v.safeInteger(), v.minValue(0))
const positive = v.pipe(natural, v.minValue(1))
export const chunkRef = v.pipe(v.string(), v.regex(/^[\w-]{43}-[\w-]{22}$/))
const expiration = v.strictObject({ time: timestamp, count: positive, bytes: natural })
export const pageSchema = v.strictObject({
  min: timestamp,
  max: timestamp,
  count: positive,
  bytes: natural,
  length: positive,
  expires: v.array(expiration),
  chunks: v.array(chunkRef),
})
export type Page = v.InferOutput<typeof pageSchema>

export function checkPage(page: Page, previous: number, modified: number) {
  const { min, max, length, count, bytes, chunks, expires } = page
  check(previous <= min && min <= max && max <= modified, 503)
  check(bytes + 32 * count <= length && (length <= chunkBytes || count === 1), 503)
  check(chunks.length === Math.ceil(length / chunkBytes), 503)
  let time = -1,
    remaining = count,
    payload = bytes
  for (const entry of expires) {
    remaining -= entry.count
    payload -= entry.bytes
    check(entry.time > time && remaining >= 0 && payload >= 0, 503)
    time = entry.time
  }
  check(remaining || !payload, 503)
}

export function live(page: Page, time: number) {
  let { count, bytes } = page
  for (const entry of page.expires) {
    if (entry.time > time) break
    count -= entry.count
    bytes -= entry.bytes
  }
  return { count, bytes }
}

// Pages are consecutive runs in Sync's newest order (stored oldest first).
// Only charge whole matching pages toward a limit: a boundary page may
// contain an arbitrary number of records outside the exclusive time range.
export function selectPages(pages: Page[], selection?: Selection) {
  if (!selection) return pages
  const { newer = -1, older = Infinity, time = Date.now() / 1000 } = selection
  if (
    selection.newer === undefined &&
    selection.older === undefined &&
    selection.limit === undefined
  )
    return pages
  let remaining = selection.limit ?? Infinity
  const selected: Page[] = []
  for (let i = pages.length - 1; i >= 0 && remaining > 0; i--) {
    const page = pages[i]
    if (page.max <= newer) break
    if (page.min >= older) continue
    const { count } = live(page, time)
    if (!count) continue
    selected.push(page)
    if (page.min > newer && page.max < older) remaining -= count
  }
  return selected.reverse()
}

export function compare(a: Item, b: Item) {
  return a.modified - b.modified || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

export function describe(rows: Item[], length: number, chunks: string[]): Page {
  const groups = new Map<number, v.InferOutput<typeof expiration>>()
  let bytes = 0
  for (const row of rows) {
    const size = Buffer.byteLength(row.payload)
    bytes += size
    if (row.expires === undefined) continue
    const time = row.expires
    const group = groups.get(time) ?? { time, count: 0, bytes: 0 }
    group.count++
    group.bytes += size
    groups.set(time, group)
  }
  return {
    min: rows[0].modified,
    max: rows[rows.length - 1].modified,
    count: rows.length,
    bytes,
    length,
    expires: [...groups.values()].sort((a, b) => a.time - b.time),
    chunks,
  }
}

// Honor prior page ends so a deletion or a timestamp change in the middle
// doesn't shift every subsequent boundary. Merge sparsely occupied pages.
export function* paginate(items: Collection['items'], ends?: Set<string>) {
  let rows: Item[] = [],
    fields: string[] = [],
    length = 2
  for (const row of Object.values(items).sort(compare)) {
    const field = `${JSON.stringify(':' + row.id)}:${JSON.stringify(row)}`
    const size = Buffer.byteLength(field)
    if (
      rows.length &&
      (length + size + 1 > chunkBytes ||
        (length >= chunkBytes / 2 && ends?.has(rows[rows.length - 1].id)))
    ) {
      yield { rows, raw: Buffer.from('{' + fields.join(',') + '}') }
      rows = []
      fields = []
      length = 2
    }
    length += size + (rows.length ? 1 : 0)
    rows.push(row)
    fields.push(field)
  }
  if (rows.length) yield { rows, raw: Buffer.from('{' + fields.join(',') + '}') }
}
