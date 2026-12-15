import type { H3Event } from 'nitro'
import { withSyncLock } from '../account/transaction.ts'
import { check } from '../core/validation.ts'
import { hawk } from '../core/hawk.ts'
import { storageHandler } from '../http/handler.ts'
import type { Context, RequestContext } from '../http/context.ts'
import { credential } from '../firefox/tokens.ts'
import { withSpace } from './execute.ts'
import { plan, resource, type Resource } from './resource.ts'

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

export function sync(run: (resource: Resource) => unknown) {
  return storageHandler((ctx, event) => execute(ctx, event, run))
}

async function execute(c: RequestContext, event: H3Event, run: (resource: Resource) => unknown) {
  const { req, origin, db, body, res } = c
  const { uid, params } = storageTarget(c, event)
  const verify = (id: string) => credential(db, origin, uid, id)
  const started = performance.now()
  let signed!: Awaited<ReturnType<typeof credential>>
  const id = await hawk(req, origin, body, db, async (id) => {
    signed = await verify(id)
    return signed.key
  })
  const queued = performance.now()
  if (c.timings) c.timings.auth = queued - started
  return withSyncLock(db, signed.did, async () => {
    if (c.timings) c.timings.queue = performance.now() - queued
    const user = await verify(id)
    check(user.key === signed.key, 401)
    const target = await plan(c, params, user)
    return withSpace(c, user, target.selection, async (store) => {
      const before = store.state.modified
      res.setHeader('X-Weave-Timestamp', Math.max(Date.now() / 1000, before).toFixed(2))
      const current = resource(c, store, target)
      const result = current && (await run(current))
      if (before !== store.state.modified)
        res.setHeader('X-Weave-Timestamp', store.state.modified.toFixed(2))
      return result
    })
  })
}
