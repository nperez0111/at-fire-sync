import { check } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { output, size } from './records.ts'
import type { Collection, Item, Snapshot } from '../space/snapshot.ts'

export function preconditions({ res, req }: Context, ts: number) {
  const since = req.headers['x-if-modified-since'],
    until = req.headers['x-if-unmodified-since']
  check(since === undefined || until === undefined)
  for (const s of [since, until])
    if (s !== undefined)
      check(
        typeof s === 'string' && /^\d+(\.\d+)?$/.test(s) && Number(s) <= Number.MAX_SAFE_INTEGER,
      )
  if (since !== undefined && ts <= Number(since)) {
    res.statusCode = 304
    return false
  }
  if (until !== undefined) check(ts <= Number(until), 412)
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
  const min = Number(q.get('newer') ?? -1),
    max = Number(q.get('older') ?? Infinity)
  const offset = Number(q.get('offset') ?? 0),
    limit = Number(q.get('limit') ?? Number.MAX_SAFE_INTEGER)
  const sort = q.get('sort') || 'newest'
  check(
    Number.isSafeInteger(offset) &&
      offset >= 0 &&
      Number.isSafeInteger(limit) &&
      limit > 0 &&
      Math.abs(min) <= Number.MAX_SAFE_INTEGER &&
      (!q.has('older') || Math.abs(max) <= Number.MAX_SAFE_INTEGER) &&
      ['index', 'oldest', 'newest'].includes(sort),
  )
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
