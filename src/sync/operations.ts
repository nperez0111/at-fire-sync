import { check, Failure } from '../core/validation.ts'
import type { Resource } from './resource.ts'
import type { Snapshot, Item, SyncStore, Collection } from '../space/snapshot.ts'
import { collectionInfo, listRecords } from './query.ts'
import { output, index, parseRecords, applyUpdates } from './records.ts'
import { prepareBatch } from './batch.ts'

function remove(
  collections: Snapshot['collections'],
  name: string,
  col: Collection,
  id: string,
  ids: string[] | undefined,
  t: number,
) {
  if (!name) return {}
  if (!id && !ids) delete collections[index(name)]
  else {
    for (const key of id ? [id] : ids!) delete col.items[index(key)]
    if (col.modified) collections[index(name)] = { ...col, modified: t }
  }
  return collections
}

async function persist(
  store: SyncStore,
  collections: Snapshot['collections'],
  t: number,
  visible: (row: Item) => boolean,
) {
  const { state } = store
  for (const [key, collection] of Object.entries(collections)) {
    const rows = Object.entries(collection.items)
    const live = rows.filter(([, row]) => visible(row))
    if (live.length !== rows.length)
      collections[key] = { ...collection, items: Object.fromEntries(live) }
  }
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

export async function erase({ c, store, name, id, col, item, ids, visible, modified }: Resource) {
  const q = c.url.searchParams
  check(
    q.size === 0 ||
      (name &&
        !id &&
        q.size === 1 &&
        ids &&
        ids.every((key) => key.trim() && /^[ -~]{1,64}$/.test(key))),
  )
  if (id) check(item, 404)
  const t = timestamp(store.state)
  const copy = { ...col, items: { ...col.items } }
  const collections = remove({ ...store.state.collections }, name, copy, id, ids, t)
  await persist(store, collections, t, visible)
  modified(t)
  return t
}

export async function write({
  c,
  store,
  namespace,
  name,
  id,
  col,
  time,
  visible,
  modified,
}: Resource) {
  const t = timestamp(store.state)
  let input: ReturnType<typeof parseRecords>
  try {
    input = parseRecords(c, id, name)
  } catch (error) {
    if (!(error instanceof SyntaxError || (error instanceof Failure && error.status === 400)))
      throw error
    c.res.statusCode = 400
    return 8 // WEAVE_INVALID_WBO
  }
  const prepared = prepareBatch(c.db, store, namespace, name, input)
  if (prepared.accepted) {
    c.res.statusCode = 202
    return { ...prepared.accepted, failed: input.failed }
  }
  if (!prepared.batchKey && !input.records.length)
    return { success: input.success, failed: input.failed, modified: col.modified }
  const copy = { ...col, items: { ...col.items } }
  applyUpdates(copy, prepared.updates, time, t)
  await persist(store, { ...store.state.collections, [index(name)]: copy }, t, visible)
  if (prepared.batchKey) c.db.del(prepared.batchKey)
  modified(t)
  return id ? t : { success: input.success, failed: input.failed, modified: t }
}

export function info({ store, info, visible }: Resource) {
  return collectionInfo(store.state, info, visible)
}

export function list({ c, col, ids, visible }: Resource) {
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
  return listRecords(c, col, ids, visible)
}

export function read({ item }: Resource) {
  check(item, 404)
  return output(item)
}
