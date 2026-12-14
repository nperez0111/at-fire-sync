import * as v from 'valibot'
import { check, parse } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { output, size } from './records.ts'
import type { Collection, Item, Snapshot } from '../space/snapshot.ts'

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

export function preconditions({ res, req }: Context, ts: number) {
  const since = parse(condition, req.headers['x-if-modified-since'])
  const until = parse(condition, req.headers['x-if-unmodified-since'])
  check(since === undefined || until === undefined)
  if (since !== undefined && ts <= since) {
    res.statusCode = 304
    return false
  }
  if (until !== undefined) check(ts <= until, 412)
  return true
}

export function collectionInfo(state: Snapshot, info: string, visible: (item: Item) => boolean) {
  const values = Object.entries(state.collections).map(([key, v]) => {
    const live = Object.values(v.items).filter(visible)
    const value =
      info === 'collections'
        ? v.modified
        : info === 'collection_counts'
          ? live.length
          : size(live) / 1024
    return [key.slice(1), value] as const
  })
  return info === 'quota'
    ? [values.reduce((sum, [, n]) => sum + n, 0), null]
    : Object.fromEntries(values)
}

export function listRecords(
  { req, res, url }: Context,
  col: Collection,
  ids: string[] | undefined,
  visible: (item: Item) => boolean,
) {
  const q = url.searchParams
  const {
    min,
    max = Infinity,
    offset,
    limit,
    sort,
  } = parse(filters, {
    min: Number(q.get('newer') ?? -1),
    max: q.has('older') ? Number(q.get('older')) : undefined,
    offset: Number(q.get('offset') ?? 0),
    limit: Number(q.get('limit') ?? Number.MAX_SAFE_INTEGER),
    sort: q.get('sort') || 'newest',
  })
  const list = Object.values(col.items).filter(
    (i) => visible(i) && i.modified > min && i.modified < max && (!ids || ids.includes(i.id)),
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
