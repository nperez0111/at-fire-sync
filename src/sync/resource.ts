import * as v from 'valibot'
import { check, Failure } from '../core/validation.ts'
import type { Context, RequestContext } from '../http/context.ts'
import { recordId, type Item, type Selection } from '../space/snapshot.ts'
import type { Space } from './execute.ts'
import { listQuery, preconditions } from './query.ts'
import { index, isVisible } from './records.ts'
import { limits } from './limits.ts'
import { batchRevision, upload } from './batch.ts'

export async function plan(
  c: Context,
  params: Record<string, string>,
  user: { did: string; kid: string },
) {
  const { req, url } = c
  const { name = '', info } = params
  if (params.name !== undefined) check(/^[\w.-]{1,32}$/.test(name), 404)
  if (info !== undefined)
    check(['collections', 'collection_counts', 'collection_usage', 'quota'].includes(info), 404)
  // Only record IDs may contain escapes. Decode the signed segment exactly once.
  const path = url.pathname
  let id = ''
  const start = params.id !== undefined ? path.lastIndexOf('/') + 1 : path.length
  check(!path.slice(0, start).includes('%'), 404)
  if (params.id !== undefined) {
    try {
      id = decodeURIComponent(path.slice(start))
    } catch {
      throw new Failure(400)
    }
    check(v.is(recordId, id))
  }
  const q = url.searchParams
  const ids = info ? undefined : q.get('ids')?.split(',')
  const request =
    req.method === 'POST' || req.method === 'PUT' ? await upload(c, user, name, id) : undefined
  const condition = preconditions(c)
  const readOnly = req.method === 'GET' || req.method === 'HEAD'
  const selection: Selection = { readOnly }
  if (info) selection.info = info
  const listing = name && !id && readOnly
  const query = listing ? listQuery(q) : undefined
  if (!name) {
    if (req.method === 'DELETE') selection.clear = true
  } else if (id) {
    selection.collection = name
    selection.ids = [id]
  } else if (request) {
    if (request.publish) {
      selection.collection = name
      // An empty commit still advances the timestamp but needs no payloads.
      selection.ids = Object.values(request.updates).map((row) => row.id)
    }
  } else if ((!listing || query) && (!ids || ids.length <= limits.max_post_records)) {
    selection.collection = name
    if (ids) selection.ids = ids
  }
  if (query && !ids) {
    if (req.method === 'GET') selection.stream = true
    selection.newer = query.min
    selection.older = query.max
    // One extra visible row determines whether the client needs another page.
    const needed = query.offset + query.limit + 1
    if (query.sort === 'newest' && Number.isSafeInteger(needed)) selection.limit = needed
  }
  if (req.method === 'DELETE' && selection.collection) {
    if (selection.ids) selection.deleteOnly = true
    else selection.clear = true
  }
  // Only a record-level precondition needs a row. A rejected collection
  // request still opens the metadata so headers and diagnostics are complete.
  if (selection.collection && !id) {
    selection.beforeLoad = (modified, revision, globalModified) =>
      condition(modified) === 200 &&
      (!request?.pending || request.pending.revision === batchRevision(revision, globalModified))
  }
  return { name, id, info, ids, query, selection, request, condition }
}

export function resource(
  c: RequestContext,
  store: Space,
  { name, id, info, ids, query, request, condition }: Awaited<ReturnType<typeof plan>>,
) {
  const { res } = c
  const { state } = store
  const time = store.time
  const visible = (item: Item) => isVisible(item, time)
  const col = state.collections[index(name)] ?? {
    modified: name ? (store.summary(time).collections[name]?.modified ?? 0) : 0,
    items: {},
  }
  const row = col.items[index(id)]
  const item = row && visible(row) ? row : undefined
  const ts = id ? (item?.modified ?? 0) : name ? col.modified : state.modified
  const modified = (t: number) => res.setHeader('X-Last-Modified', t.toFixed(2))
  modified(ts)
  const status = condition(ts)
  if (status !== 200) {
    // Keep the resource's X-Last-Modified on a failed conditional request.
    res.statusCode = status
    if (status === 412) res.end('0')
    return
  }
  check(!ids || ids.length <= limits.max_post_records)
  return { c, store, name, id, info, col, item, time, visible, ids, query, request, modified }
}

export type Resource = NonNullable<ReturnType<typeof resource>>
