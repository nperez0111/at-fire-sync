import * as v from 'valibot'
import { check } from '../core/validation.ts'
import type { Resource } from './resource.ts'
import { recordId, type Snapshot, type Collection } from '../space/snapshot.ts'
import { collectionInfo, listRecords } from './query.ts'
import { output, index, applyUpdates } from './records.ts'
import { prepareBatch } from './batch.ts'
import { bestEffort } from './diagnostics.ts'

async function persist({ store, name, visible }: Resource, t: number, replacement?: Collection) {
  const { state } = store
  const collections = name ? { ...state.collections } : {}
  if (replacement) {
    for (const key in replacement.items)
      if (!visible(replacement.items[key])) delete replacement.items[key]
    collections[index(name)] = replacement
  } else if (name) delete collections[index(name)]
  // commit closes over state. Preserve the previous tree for a failed write.
  const previous = { ...state }
  Object.assign(state, { modified: t, collections })
  try {
    await store.commit()
  } catch (error) {
    Object.assign(state, previous)
    throw error
  }
}

function timestamp(state: Snapshot) {
  const t = Math.max(Math.floor(Date.now() / 10) / 100, Math.round(state.modified * 100 + 1) / 100)
  check(t < Date.now() / 1000 + 1, 503)
  return t
}

export async function erase(target: Resource) {
  const { c, store, name, id, col, item, ids, modified } = target
  const q = c.url.searchParams
  check(
    q.size === 0 ||
      (name && !id && q.size === 1 && ids && ids.every((key) => key.trim() && v.is(recordId, key))),
  )
  if (id) check(item, 404)
  const t = timestamp(store.state)
  let replacement: Collection | undefined
  const keys = id ? [id] : ids
  if (keys && col.modified) {
    replacement = { modified: t, items: { ...col.items } }
    for (const key of keys) delete replacement.items[index(key)]
  }
  await persist(target, t, replacement)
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
  const copy = { ...col, items: { ...col.items } }
  applyUpdates(copy, prepared.updates, time, t)
  await persist(target, t, copy)
  // The committed revision prevents replay even if the batch survives until expiry.
  if (prepared.cleanup) await bestEffort(prepared.cleanup)
  modified(t)
  return id ? t : { success: input.success, failed: input.failed, modified: t }
}

export function info({ store, info, time }: Resource) {
  return collectionInfo(store.summary(time), info)
}

export function list({ c, store, col, ids, visible, query }: Resource) {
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
  const rows =
    !ids && c.req.method === 'GET'
      ? store.scan({
          newer: query.min,
          older: query.max,
          reverse: query.sort === 'newest',
          limit: query.sort === 'index' ? undefined : query.limit + query.offset + 1,
        })
      : undefined
  return listRecords(c, col, ids, visible, query, rows)
}

export function read({ item }: Resource) {
  check(item, 404)
  return output(item)
}
