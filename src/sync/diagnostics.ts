import { log } from '../core/log.ts'
import { keys } from '../core/keys.ts'
import { markChecked } from '../oauth/checks.ts'
import { now } from '../core/time.ts'
import type { Context } from '../http/context.ts'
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
  c: Context,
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
      const transfer =
        status === 200 &&
        c.url.pathname.includes('/storage/') &&
        (req.method === 'PUT' ||
          req.method === 'POST' ||
          (req.method === 'GET' && !!result && (!Array.isArray(result) || result.length > 0)))
      const unresolved = previous?.error && !transfer && req.method === 'GET'
      const update = {
        lastSuccess: unresolved ? previous.lastSuccess : time,
        error: unresolved ? previous.error : undefined,
        lastFailure: previous?.lastFailure,
        usage: store.usage,
        ...store.summary(Date.now() / 1000),
      }
      await db.transaction(async () => {
        if (transfer) await db.set(keys.activity(user.grant), time, 180 * 86400)
        await db.set(key, update)
      })
    })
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
