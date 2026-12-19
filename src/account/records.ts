import { pageBinding } from './page-binding.ts'
import { withSyncLock } from './transaction.ts'
import { keys } from '../core/keys.ts'
import { checkLink } from '../firefox/link.ts'
import { generationDigest } from '../space/generation.ts'
import { SpaceFailure } from '../space/personal.ts'
import { check } from '../core/validation.ts'
import type { RequestContext } from '../http/context.ts'
import { withSpace } from '../sync/execute.ts'
import { plan, resource } from '../sync/resource.ts'
import { info, list, write } from '../sync/operations.ts'
import { index } from '../sync/records.ts'

export function explorerRecords(c: RequestContext, name?: string) {
  const { db, browser, did, origin, req } = c
  const editing = req.method === 'POST'
  const bookmarks = name === 'bookmarks'
  const zen = req.headers['x-bookmark-library'] === 'zen'
  check(browser && did && req.headers['x-account-binding'] === pageBinding(c), 403)
  if (editing) {
    check(req.headers.origin === origin && (name === 'spaces' || bookmarks), 403)
    const q = c.url.searchParams
    check(q.size === 1 && q.has('revision'))
    check(
      req.headers['content-type'] === 'application/json' &&
        (bookmarks || zen || c.body.length <= 2048),
    )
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
    const library = req.headers['x-bookmark-library'] === '1'
    if (library || zen) {
      const collection = zen ? 'spaces' : 'bookmarks'
      check(name === undefined || name === 'crypto' || name === collection, 403)
      target.selection.revisionCollections = ['crypto', 'meta', collection]
    }
    if (editing) {
      const input = target.request?.input
      check(
        input &&
          input.records.length > 0 &&
          input.records.length <= (bookmarks || zen ? 3 : 1) &&
          Object.keys(input.failed).length === 0,
      )
      for (const row of input.records) {
        check(row.payload && Object.keys(row).length === 2)
        check(
          bookmarks
            ? /^(?:toolbar|menu|unfiled|mobile|[\w-]{12})$/.test(row.id)
            : row.id !== 'layout',
        )
      }
    } else if (name !== undefined) {
      check(c.url.searchParams.has('revision') && target.query?.sort === 'newest')
      if (target.ids)
        check(
          bookmarks || (name === 'crypto' && target.ids.length === 1 && target.ids[0] === 'keys'),
        )
      else check(target.query.limit <= (bookmarks || (zen && name === 'spaces') ? 100 : 25))
    }
    const link = await checkLink(db, did, origin, kid, proof)
    // A fresh installation can read an existing Space without creating a link.
    // open() checks the generation against the remote marker on every request.
    const generation = generationDigest(did, kid, proof)
    check(!link || (link.did === did && link.generation === generation), 403)
    if (await db.get(keys.resetPending(did))) throw new SpaceFailure(403, 'reset_in_progress')
    return withSpace(c, { did, kid, generation }, target.selection, async (store) => {
      const current = resource(c, store, target)
      if (!current) return
      if (zen && name === undefined)
        c.res.setHeader('X-Zen-Count', String(store.summary.collections.spaces?.count ?? 0))
      if (library && name === undefined) {
        c.res.setHeader('X-Bookmark-Count', String(store.summary.collections.bookmarks?.count ?? 0))
        // Discover Zen from the same head without pinning bookmark edits to tab activity.
        const spaces = await store.collectionModified('spaces')
        const collections = info(current)
        return spaces === undefined ? collections : { ...collections, spaces }
      }
      if (!editing) return name === undefined ? info(current) : list(current)
      if (bookmarks) return write(current)
      const ids = target.selection.ids!
      const missing = ids.filter((id) => !current.col.items[index(id)])
      check(
        !missing.length ||
          (zen &&
            ids.length === 2 &&
            missing.length === 1 &&
            /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(missing[0])),
        412,
      )
      return write(current)
    })
  })
}
