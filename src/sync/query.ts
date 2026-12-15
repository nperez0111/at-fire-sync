import * as v from 'valibot'
import { check, parse } from '../core/validation.ts'
import type { Context, RequestContext } from '../http/context.ts'
import { Spool } from './spool.ts'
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

export async function listRecords(
  { req, res, url }: Pick<RequestContext, 'req' | 'res' | 'url'>,
  col: Collection,
  ids: string[] | undefined,
  visible: (item: Item) => boolean,
  { min, max = Infinity, offset, limit, sort }: NonNullable<ReturnType<typeof listQuery>>,
  scan?: AsyncIterable<Item>,
) {
  const full = url.searchParams.has('full')
  const lines = req.headers.accept === 'application/newlines'
  const indexed = sort === 'index'
  // Only an explicit ID list needs to be put into timestamp order locally.
  const source =
    scan ??
    Object.values(col.items)
      .filter(
        (i) => visible(i) && i.modified > min && i.modified < max && (!ids || ids.includes(i.id)),
      )
      .sort(
        (a, b) =>
          (a.modified - b.modified || (a.id < b.id ? -1 : 1)) * (sort === 'oldest' ? 1 : -1),
      )
  const spool = new Spool()
  let seen = 0
  try {
    for await (const item of source) {
      check(!res.signal?.aborted, 503)
      seen++
      if (!indexed && seen <= offset) continue
      // One extra live row proves the next offset exists.
      if (!indexed && spool.count === limit) break
      const body = JSON.stringify(full ? output(item) : item.id)
      if (indexed) spool.add(body, item.sortindex ?? -1000000000, item.id)
      else spool.add(body)
    }
    check(!res.signal?.aborted, 503)
    const count = Math.min(limit, Math.max(0, seen - offset))
    res.setHeader('X-Weave-Records', count)
    if (seen - offset > limit) res.setHeader('X-Weave-Next-Offset', offset + limit)
    if (lines) res.setHeader('content-type', 'application/newlines')
    if (req.method === 'HEAD') {
      spool.close()
      return res.end()
    }
    res.end(spool.body(indexed ? offset : 0, count, lines, res.signal))
  } catch (error) {
    spool.close()
    throw error
  }
}
