import * as v from 'valibot'
import { check, Failure } from '../core/validation.ts'
import type { Context } from '../http/context.ts'
import { recordId, type Item, type SyncStore } from '../space/snapshot.ts'
import { preconditions } from './query.ts'
import { index, isVisible } from './records.ts'
import { limits } from './limits.ts'

export function resource(
  c: Context,
  store: SyncStore,
  namespace: string,
  params: Record<string, string>,
) {
  const { res, url } = c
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
  const { state } = store
  const time = Date.now() / 1000
  const visible = (item: Item) => isVisible(item, time)
  const q = url.searchParams
  const col = state.collections[index(name)] || { modified: 0, items: {} }
  const row = col.items[index(id)]
  const item = row && visible(row) ? row : undefined
  const ts = id ? (item?.modified ?? 0) : name ? col.modified : state.modified
  const modified = (t: number) => res.setHeader('X-Last-Modified', t.toFixed(2))
  modified(ts)
  try {
    if (!preconditions(c, ts)) return
  } catch (error) {
    if (!(error instanceof Failure) || error.status !== 412) throw error
    // Keep the resource's X-Last-Modified on a failed conditional request.
    res.statusCode = 412
    res.end('0')
    return
  }
  const ids = info ? undefined : q.get('ids')?.split(',')
  check(!ids || ids.length <= limits.max_post_records)
  return { c, store, namespace, name, id, info, col, item, time, visible, ids, modified }
}

export type Resource = NonNullable<ReturnType<typeof resource>>
