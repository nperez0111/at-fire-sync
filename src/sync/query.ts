import * as v from 'valibot'
import { check, parse } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { output } from './records.ts'
import type { Collection, Item, Summary } from '../space/snapshot.ts'

const time = v.pipe(
  v.number(),
  v.minValue(Number.MIN_SAFE_INTEGER),
  v.maxValue(Number.MAX_SAFE_INTEGER),
)
const condition = v.optional(
  v.pipe(v.string(), v.regex(/^\d+(\.\d+)?$/), v.transform(Number), time),
)
const filters = v.object({
  offset: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  limit: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  min: time,
  max: v.optional(time),
  sort: v.picklist(['index', 'oldest', 'newest']),
})

export function preconditions({ req }: Context) {
  const since = parse(condition, req.headers['x-if-modified-since'])
  const until = parse(condition, req.headers['x-if-unmodified-since'])
  check(since === undefined || until === undefined)
  return (ts: number) => {
    if (since !== undefined && ts <= since) return 304
    if (until !== undefined && ts > until) return 412
    return 200
  }
}

export function collectionInfo({ bytes, collections }: Summary, info: string) {
  if (info === 'quota') return [bytes / 1024, null]
  return Object.fromEntries(
    Object.entries(collections).map(([key, col]) => [
      key,
      info === 'collections'
        ? col.modified
        : info === 'collection_counts'
          ? col.count
          : col.bytes / 1024,
    ]),
  )
}

export function listQuery(q: URLSearchParams) {
  const parsed = v.safeParse(filters, {
    min: Number(q.get('newer') ?? -1),
    max: q.has('older') ? Number(q.get('older')) : undefined,
    offset: Number(q.get('offset') ?? 0),
    limit: Number(q.get('limit') ?? Number.MAX_SAFE_INTEGER),
    sort: q.get('sort') || 'newest',
  })
  return parsed.success ? parsed.output : undefined
}

export function listRecords(
  { req, res, url }: Context,
  col: Collection,
  ids: string[] | undefined,
  visible: (item: Item) => boolean,
  { min, max = Infinity, offset, limit, sort }: NonNullable<ReturnType<typeof listQuery>>,
) {
  const q = url.searchParams
  const selected = ids && new Set(ids)
  const list = Object.values(col.items).filter(
    (i) => visible(i) && i.modified > min && i.modified < max && (!selected || selected.has(i.id)),
  )
  const score = (i: Item) => (sort === 'index' ? (i.sortindex ?? -Infinity) : i.modified)
  list.sort(
    (a, b) => (score(a) - score(b) || (a.id < b.id ? -1 : 1)) * (sort === 'oldest' ? 1 : -1),
  )
  const result = list.slice(offset, offset + limit).map((i) => (q.has('full') ? output(i) : i.id))
  res.setHeader('X-Weave-Records', result.length)
  if (offset + limit < list.length) res.setHeader('X-Weave-Next-Offset', offset + limit)
  if (req.headers.accept === 'application/newlines') {
    res.setHeader('content-type', 'application/newlines')
    return res.end(result.map((x) => JSON.stringify(x) + '\n').join(''))
  }
  return result
}
