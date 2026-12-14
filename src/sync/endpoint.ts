import type { H3Event } from 'nitro'
import { check, Failure } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { hawk } from '../core/hawk.ts'
import { locked } from '../core/lock.ts'
import { type Context } from '../http/context.ts'
import { credential } from '../firefox/tokens.ts'
import type { remote } from '../space/remote.ts'
import { withSpace } from './diagnostics.ts'
import type { Snapshot, Item, SyncStore, Collection } from '../space/snapshot.ts'
import { preconditions, collectionInfo, listRecords } from './query.ts'
import { output, index, parseRecords, applyUpdates, isVisible } from './records.ts'
import { prepareBatch } from './batch.ts'
import { limits } from './limits.ts'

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

function resource(c: Context, store: SyncStore, namespace: string, params: Record<string, string>) {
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
    check(/^[ -~]{1,64}$/.test(id))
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

type Resource = NonNullable<ReturnType<typeof resource>>

export function storageTarget(c: Context, event: H3Event) {
  const params = event.context.params
  const uid = params?.uid
  check(params && uid && /^\d{1,10}$/.test(uid), 404)
  const { url } = c
  check(url.pathname.split('/', 3)[2] === uid, 404)
  check(!url.pathname.endsWith('/') || url.pathname === `/1.5/${uid}/`, 404)
  c.res.setHeader('X-Weave-Timestamp', (Date.now() / 1000).toFixed(2))
  return { uid, params, url }
}

export async function sync(
  c: Context & { getRemote: typeof remote },
  event: H3Event,
  run: (r: Resource) => unknown,
) {
  const { req, origin, db, body, res } = c
  const { uid, params } = storageTarget(c, event)
  const verify = (id: string) => credential(db, origin, uid, id)
  const id = hawk(req, origin, body, db, (id) => verify(id).key)
  const user = verify(id)
  return locked('sync:' + user.did, async () => {
    check(verify(id).key === user.key, 401)
    return withSpace(c, user, async (store) => {
      const before = store.state.modified
      res.setHeader('X-Weave-Timestamp', Math.max(Date.now() / 1000, before).toFixed(2))
      const target = resource(c, store, hash(user.did + ':' + user.kid), params)
      const result = target && (await run(target))
      if (before !== store.state.modified)
        res.setHeader('X-Weave-Timestamp', store.state.modified.toFixed(2))
      return result
    })
  })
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
