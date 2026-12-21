import { pageBinding } from './page-binding.ts'
import { withSyncLock } from './transaction.ts'
import { keys } from '../core/keys.ts'
import { check } from '../core/validation.ts'
import { checkLink } from '../firefox/link.ts'
import type { RequestContext } from '../http/context.ts'
import { generationDigest } from '../space/generation.ts'
import { SpaceFailure } from '../space/personal.ts'
import { withSpace, type Space } from '../sync/execute.ts'
import { plan } from '../sync/resource.ts'

type Target = Awaited<ReturnType<typeof plan>>

// Callers authorize the collection and validate its operation before opening the Space.
export function browserRecords(
  c: RequestContext,
  collection: string,
  name: string | undefined,
  validate: (target: Target) => void,
  run: (store: Space, target: Target) => Promise<unknown>,
) {
  const { db, browser, did, origin, req } = c
  check(browser && did && req.headers['x-account-binding'] === pageBinding(c), 403)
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
    validate(target)
    const link = await checkLink(db, did, origin, kid, proof)
    // A fresh installation can read an existing Space without creating a link.
    // open() checks the generation against the remote marker on every request.
    const generation = generationDigest(did, kid, proof)
    check(!link || (link.did === did && link.generation === generation), 403)
    if (await db.get(keys.resetPending(did))) throw new SpaceFailure(403, 'reset_in_progress')
    return withSpace(c, { did, kid, generation }, target.selection, (store) => run(store, target))
  })
}
