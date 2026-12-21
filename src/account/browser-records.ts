import { boundPage } from './page-binding.ts'
import { withSyncLock } from './transaction.ts'
import { keys } from '../core/keys.ts'
import { check, json, jsonObject, parse } from '../core/validation.ts'
import { checkLink } from '../firefox/link.ts'
import type { RequestContext } from '../http/context.ts'
import { generationDigest } from '../space/generation.ts'
import { SpaceFailure } from '../space/personal.ts'
import { withSpace, type Space } from '../sync/execute.ts'
import { plan, resource, type Resource } from '../sync/resource.ts'
import { info, list, write } from '../sync/operations.ts'
import { index } from '../sync/records.ts'
import { historyPageSize } from '../../shared/collections.ts'

type Target = Awaited<ReturnType<typeof plan>>
// The inspector may also open spaces. Only library routes allow multi-record edits.
type Scope =
  | { mode: 'library'; collection: 'bookmarks' | 'spaces' }
  | { mode: 'single'; collection: string }

// Only the browser can authenticate the contents. Reject accidental cleartext
// and malformed envelopes before opening a Space for a single-record edit.
function envelope(payload: string) {
  const fields = parse(jsonObject, parse(json, payload))
  const { IV, ciphertext, hmac } = fields
  check(Object.keys(fields).length === 3)
  check(typeof IV === 'string' && typeof ciphertext === 'string' && ciphertext)
  check(typeof hmac === 'string' && /^[a-f0-9]{64}$/.test(hmac))
  const iv = Buffer.from(IV, 'base64')
  const bytes = Buffer.from(ciphertext, 'base64')
  check(iv.length === 16 && iv.toString('base64') === IV && iv.some(Boolean))
  check(bytes.length % 16 === 0 && bytes.toString('base64') === ciphertext)
}

function validate(c: RequestContext, target: Target, { collection, mode }: Scope) {
  const { name, query, ids, request } = target
  if (c.req.method === 'POST') {
    const input = request?.input
    check(input && input.records.length && !Object.keys(input.failed).length)
    check(input.records.length <= (mode === 'library' ? 3 : 1))
    for (const row of input.records) {
      check(row.payload && Object.keys(row).length === 2)
      if (mode === 'single') envelope(row.payload)
      else if (name === 'bookmarks')
        check(/^(?:toolbar|menu|unfiled|mobile|[\w-]{12})$/.test(row.id))
      else check(row.id !== 'layout')
    }
  } else if (!target.info) {
    check(c.url.searchParams.has('revision') && query?.sort === 'newest')
    if (ids) {
      if (name === 'crypto') check(ids.length === 1 && ids[0] === 'keys')
      else check(mode === 'library' && name === 'bookmarks')
    } else {
      const limit = mode === 'library' ? 100 : collection === 'history' ? historyPageSize : 25
      check(name === collection && query.limit <= limit)
    }
  }
}

async function metadata(
  c: RequestContext,
  store: Space,
  target: Target,
  { collection, mode }: Scope,
) {
  const { collections } = store.summary
  let spaces: number | undefined
  let countHeader: string | undefined
  if (mode === 'library') {
    // Discover Zen without pinning bookmark edits to tab activity. Conditions
    // and X-Last-Modified must reflect only the metadata we return.
    if (collection === 'bookmarks') spaces = await store.collectionModified('spaces')
    countHeader = collection === 'bookmarks' ? 'X-Bookmark-Count' : 'X-Zen-Count'
    const modified = Math.max(spaces ?? 0, ...Object.values(collections).map((col) => col.modified))
    store = { ...store, state: { ...store.state, modified } }
  } else if (collection === 'history') countHeader = 'X-History-Count'
  const current = resource(c, store, target)
  if (!current) return
  if (countHeader) c.res.setHeader(countHeader, String(collections[collection]?.count ?? 0))
  const result = info(current)
  return spaces === undefined ? result : { ...result, spaces }
}

function checkEdits({ col: { items }, name }: Resource, ids: string[], { mode }: Scope) {
  if (mode === 'single') check(items[index(ids[0])], 412)
  else if (name === 'spaces') {
    const missing = ids.filter((id) => !items[index(id)])
    check(
      !missing.length ||
        (ids.length === 2 &&
          missing.length === 1 &&
          /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(missing[0])),
      412,
    )
  }
}

// Routes authorize the collection; every operation uses the same revision and proof checks.
export function browserRecords(c: RequestContext, name: string | undefined, scope: Scope) {
  const { collection } = scope
  const { db, origin, req } = c
  const { browser, did } = boundPage(c)
  check(name === undefined || name === 'crypto' || name === collection, 403)
  if (req.method === 'POST') {
    check(req.headers.origin === origin && name === collection, 403)
    const q = c.url.searchParams
    check(q.size === 1 && q.has('revision'))
    check(req.headers['content-type'] === 'application/json')
  } else check(req.method === 'GET', 403)
  const proof = req.headers['x-sync-proof']
  const kid = req.headers['x-sync-key-id']
  check(typeof proof === 'string' && proof && typeof kid === 'string', 403)
  return withSyncLock(db, did, async () => {
    check((await db.get(keys.browser(browser))) === did, 403)
    const target = await plan(c, name === undefined ? { info: 'collections' } : { name }, {
      did,
      kid,
    })
    target.selection.revisionCollections = [...new Set(['crypto', 'meta', collection])]
    validate(c, target, scope)
    const link = await checkLink(db, did, origin, kid, proof)
    // A fresh installation can read an existing Space without creating a link.
    // open() checks the generation against the remote marker on every request.
    const generation = generationDigest(did, kid, proof)
    check(!link || (link.did === did && link.generation === generation), 403)
    if (await db.get(keys.resetPending(did))) throw new SpaceFailure(403, 'reset_in_progress')
    return withSpace(c, { did, kid, generation }, target.selection, async (store) => {
      if (target.info) return metadata(c, store, target, scope)
      const current = resource(c, store, target)
      if (!current) return
      if (req.method === 'GET') return list(current)
      checkEdits(current, target.selection.ids!, scope)
      return write(current)
    })
  })
}
