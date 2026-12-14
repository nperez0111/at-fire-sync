import { check, type Context } from '../core/shared.ts'
import { limits } from './limits.ts'
import type { Collection, Item } from './snapshot.ts'

export type Update = {
  id: string
  payload?: string | null
  sortindex?: number | null
  ttl?: number | null
}
function validate(b: Update): Update {
  check(
    b &&
      typeof b === 'object' &&
      !Array.isArray(b) &&
      typeof b.id === 'string' &&
      /^[ -~]{1,64}$/.test(b.id),
  )
  if (b.payload != null) {
    check(typeof b.payload === 'string')
    check(Buffer.byteLength(b.payload) <= limits.max_record_payload_bytes, 413)
  }
  if (b.ttl != null) check(Number.isInteger(b.ttl) && b.ttl >= 0 && b.ttl <= 999999999)
  if (b.sortindex != null)
    check(Number.isInteger(b.sortindex) && Math.abs(b.sortindex) <= 999999999)
  // Keep omission distinct from explicit null, including across batch requests.
  const update: Update = { id: b.id }
  if (Object.hasOwn(b, 'payload')) update.payload = b.payload
  if (Object.hasOwn(b, 'sortindex')) update.sortindex = b.sortindex
  if (Object.hasOwn(b, 'ttl')) update.ttl = b.ttl
  return update
}

export function output({ expires: _expires, ...item }: Item) {
  return item
}
export function size(items: Update[]) {
  return items.reduce((n, i) => n + Buffer.byteLength(i.payload ?? ''), 0)
}
export function index(id: string) {
  return ':' + id
}

export function isVisible(item: Item, time: number) {
  return item.expires === undefined || item.expires > time
}

export function parseRecords({ req, body, url }: Context, id: string, post: boolean) {
  const batch = url.searchParams.get('batch')
  const commit = url.searchParams.get('commit')
  check(commit === null || (commit === 'true' && batch !== null))
  for (const [header, limit] of Object.entries({
    'x-weave-records': limits.max_post_records,
    'x-weave-bytes': limits.max_post_bytes,
    'x-weave-total-records': limits.max_total_records,
    'x-weave-total-bytes': limits.max_total_bytes,
  })) {
    const value = req.headers[header]
    if (value === undefined) continue
    check(post && (!header.includes('total') || batch !== null))
    check(typeof value === 'string' && /^\d+$/.test(value))
    check(Number(value) <= limit, 413)
  }
  const lines =
    req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/newlines'
  check(post || !lines)
  const data = lines ? body.trim().split('\n').filter(Boolean) : JSON.parse(body)
  if (!post) check(data && typeof data === 'object' && !Array.isArray(data))
  const input = post ? data : [{ ...data, id }]
  check(Array.isArray(input))
  check(input.length <= limits.max_post_records, 413)
  const records = input.map((b) => validate(lines ? JSON.parse(b) : b))
  const success = records.map((b) => b.id)
  check(new Set(success).size === success.length)
  const bytes = size(records)
  check(bytes <= limits.max_post_bytes, 413)
  if (batch !== null) check(post)
  return { records, success, bytes, batch, commit }
}

export function applyUpdates(
  col: Collection,
  updates: Record<string, Update>,
  time: number,
  t: number,
) {
  for (const [key, b] of Object.entries(updates)) {
    const old = col.items[key]
    const row: Item =
      old && isVisible(old, time) ? { ...old } : { id: b.id, payload: '', modified: t }
    if ('payload' in b) {
      row.payload = b.payload ?? ''
      row.modified = t
    }
    if ('sortindex' in b) {
      row.sortindex = b.sortindex ?? undefined
      row.modified = t
    }
    if ('ttl' in b) row.expires = b.ttl == null ? undefined : time + b.ttl
    col.items[key] = row
  }
  col.modified = t
}
