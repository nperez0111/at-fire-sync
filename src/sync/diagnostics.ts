import { log } from '../core/log.ts'
import { keys } from '../core/keys.ts'
import { markChecked } from '../oauth/checks.ts'
import { now } from '../core/time.ts'
import type { Context, RequestContext } from '../http/context.ts'
import { UnsupportedFormat } from '../space/format.ts'
import { ProviderFailure } from '../space/remote.ts'
import type { Space } from './execute.ts'

export async function bestEffort(save: () => Promise<void>) {
  try {
    await save()
  } catch {
    log({ event: 'diagnostics_failed' })
  }
}

export async function recordSuccess(
  c: RequestContext,
  user: { did: string; grant: string },
  store: Space,
  result: unknown,
  checkedAt?: number,
) {
  const {
    db,
    req,
    res: { statusCode: status },
  } = c
  const key = keys.syncStatus(user.did)
  if (status < 400 && status !== 202)
    await bestEffort(async () => {
      const time = now()
      // The Space request already restored and used the same OAuth grant.
      // Count from request start, not the end of a potentially long transfer.
      if (checkedAt !== undefined) markChecked(db, user.did, checkedAt)
      const previous = await db.get(key)
      const count = c.res.headers.get('X-Weave-Records')
      const transfer =
        status === 200 &&
        c.url.pathname.includes('/storage/') &&
        (req.method === 'PUT' ||
          req.method === 'POST' ||
          (req.method === 'GET' &&
            (count === null
              ? !!result && (!Array.isArray(result) || result.length > 0)
              : Number(count) > 0)))
      const unresolved = previous?.error && !transfer && req.method === 'GET'
      const update = {
        lastSuccess: unresolved ? previous.lastSuccess : time,
        error: unresolved ? previous.error : undefined,
        lastFailure: previous?.lastFailure,
        ...latestUsage(store, previous?.collections),
      }
      await db.transaction(async () => {
        if (transfer) await db.set(keys.activity(user.grant), time, 180 * 86400)
        await db.set(key, update)
      })
    })
}

// Never fetch unrelated expiration indexes merely to refresh the dashboard.
function latestUsage(store: Space, previous?: ReturnType<Space['summary']>['collections']) {
  if (store.summaryScope === 'none') return { collections: previous }
  const { collections } = store.summary(store.time)
  if (store.summaryScope === 'full') return { collections }
  if (store.summaryScope === 'single') {
    const updated = { ...previous, ...collections }
    if (store.selectedName && !Object.hasOwn(collections, store.selectedName))
      delete updated[store.selectedName]
    return { collections: updated }
  }
  if (!previous) return {}
  return {
    collections: Object.fromEntries(
      Object.entries(previous).filter(([name]) => Object.hasOwn(collections, name)),
    ),
  }
}

export async function recordFailure({ db }: Context, did: string, status: number, error: unknown) {
  const key = keys.syncStatus(did)
  if (error instanceof UnsupportedFormat || status >= 500 || status === 413 || status === 403)
    await bestEffort(async () => {
      const reason =
        error instanceof UnsupportedFormat
          ? 'format'
          : error instanceof ProviderFailure
            ? error.reason
            : status === 413
              ? 'size'
              : status === 403
                ? 'authorization'
                : 'unavailable'
      await db.set(key, { ...(await db.get(key)), lastFailure: now(), error: reason })
    })
}
