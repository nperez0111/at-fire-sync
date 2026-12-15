import * as v from 'valibot'
import { check } from '../core/validation.ts'
import type { Resource } from './resource.ts'
import { recordId, type Snapshot } from '../space/snapshot.ts'
import { collectionInfo, listRecords } from './query.ts'
import { output, recordEdits } from './records.ts'
import { prepareBatch } from './batch.ts'
import { bestEffort } from './diagnostics.ts'

function timestamp(state: Snapshot) {
  const t = Math.max(Math.floor(Date.now() / 10) / 100, Math.round(state.modified * 100 + 1) / 100)
  check(t < Date.now() / 1000 + 1, 503)
  return t
}

export async function erase(target: Resource) {
  const { c, store, name, id, item, ids, modified } = target
  const q = c.url.searchParams
  check(
    q.size === 0 ||
      (name && !id && q.size === 1 && ids && ids.every((key) => key.trim() && v.is(recordId, key))),
  )
  if (id) check(item, 404)
  const t = timestamp(store.state)
  const keys = id ? [id] : ids
  await store.commit(t, keys && new Map(keys.map((key) => [key, null])))
  modified(t)
  return t
}

export async function write(target: Resource) {
  const { c, store, request, id, col, time, modified } = target
  const t = timestamp(store.state)
  check(request)
  const { error, input } = request
  if (error) {
    if (error.status !== 400) throw error
    c.res.statusCode = 400
    return 8 // WEAVE_INVALID_WBO
  }
  const prepared = await prepareBatch(c.db, store, request)
  if (prepared.accepted) {
    c.res.statusCode = 202
    return { ...prepared.accepted, failed: input.failed }
  }
  if (!prepared.batchKey && !input.records.length)
    return { success: input.success, failed: input.failed, modified: col.modified }
  await store.commit(t, recordEdits(col, prepared.updates, time, t))
  // The committed revision prevents replay even if the batch survives until expiry.
  if (prepared.cleanup) await bestEffort(prepared.cleanup)
  modified(t)
  return id ? t : { success: input.success, failed: input.failed, modified: t }
}

export function info({ store, info }: Resource) {
  return collectionInfo(store.summary, info)
}

export function list({ c, store, col, ids, query }: Resource) {
  const accept = c.req.headers.accept
  if (accept) {
    const formats = accept
      .toLowerCase()
      .split(',')
      .map((part) => part.split(';')[0].trim())
    const format = formats.find((type) =>
      ['application/json', 'application/newlines', 'application/*', '*/*'].includes(type),
    )
    check(format, 406)
    c.req.headers.accept = format
  }
  check(query)
  const indexed = query.sort === 'index' && c.req.method !== 'HEAD'
  const skipped = !ids && !indexed ? query.offset : 0
  const rows = !ids
    ? store.scan({
        newer: query.min,
        older: query.max,
        reverse: query.sort === 'newest',
        offset: skipped,
        limit: indexed ? undefined : query.limit + 1,
      })
    : undefined
  return listRecords(c, col, query, rows, skipped)
}

export function read({ item }: Resource) {
  check(item, 404)
  return output(item)
}
