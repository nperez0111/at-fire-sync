import { log } from '../core/log.ts'
import { keys } from '../core/keys.ts'
import { markChecked } from '../oauth/checks.ts'
import { now } from '../core/time.ts'
import type { Context } from '../http/context.ts'
import { ProviderFailure } from '../space/remote.ts'
import type { open } from '../space/publish.ts'
import type { Snapshot } from '../space/snapshot.ts'
import { isVisible } from './records.ts'

function summary(state: Snapshot, time: number) {
  let bytes = 0
  const collections = Object.fromEntries(
    Object.entries(state.collections).map(([name, col]) => {
      let count = 0,
        size = 0
      for (const item of Object.values(col.items)) {
        if (!isVisible(item, time)) continue
        count++
        size += Buffer.byteLength(item.payload)
      }
      bytes += size
      return [name.slice(1), { count, bytes: size, modified: col.modified }]
    }),
  )
  return { bytes, collections }
}

function bestEffort(save: () => void) {
  try {
    save()
  } catch {
    log({ event: 'diagnostics_failed' })
  }
}

export function recordSuccess(
  c: Context,
  user: { did: string; grant: string },
  store: Awaited<ReturnType<typeof open>>,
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
    bestEffort(() => {
      const time = now()
      // The Space request already restored and used the same OAuth grant.
      // Count from request start, not the end of a potentially long transfer.
      if (checkedAt !== undefined) markChecked(db, user.did, checkedAt)
      const previous = db.get(key)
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
        ...summary(store.state, time),
      }
      db.transaction(() => {
        if (transfer) db.set(keys.activity(user.grant), time, 180 * 86400)
        db.set(key, update)
      })
    })
}

export function recordFailure({ db }: Context, did: string, status: number, error: unknown) {
  const key = keys.syncStatus(did)
  if (status >= 500 || status === 413 || status === 403)
    bestEffort(() => {
      const reason =
        error instanceof ProviderFailure
          ? error.reason
          : status === 413
            ? 'size'
            : status === 403
              ? 'authorization'
              : 'unavailable'
      db.set(key, { ...db.get(key), lastFailure: now(), error: reason })
    })
}
