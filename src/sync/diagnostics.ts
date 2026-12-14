import { log } from '../core/log.ts'
import { markChecked } from '../oauth/checks.ts'
import { Failure } from '../core/validation.ts'
import { now } from '../core/time.ts'
import { type Context } from '../http/context.ts'
import { ProviderFailure, type Call, type remote } from '../space/remote.ts'
import { open } from '../space/publish.ts'
import { type Snapshot } from '../space/snapshot.ts'
import type { SyncStore } from '../space/snapshot.ts'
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

export async function withSpace(
  c: Context & { getRemote: typeof remote },
  user: { did: string; kid: string; grant: string },
  run: (store: SyncStore) => Promise<unknown>,
) {
  const { db, oauth, getRemote, req, res } = c
  const key = 'sync-status:' + user.did
  const start = Date.now()
  let calls = 0,
    read_bytes = 0,
    written_bytes = 0,
    status = 503
  try {
    const request = await getRemote(oauth, user.did)
    const measured: Call = async (op, data, missing) => {
      calls++
      if (!op.startsWith('get')) written_bytes += Buffer.byteLength(JSON.stringify(data))
      const started = performance.now()
      let response
      try {
        response = await request(op, data, missing)
      } finally {
        if (c.timings) c.timings.space = (c.timings.space ?? 0) + (performance.now() - started)
      }
      if (response) read_bytes += Buffer.byteLength(JSON.stringify(response))
      return response
    }
    const store = await open(measured, user.did, user.kid)
    const result = await run(store)
    status = res.statusCode
    if (status < 400 && status !== 202)
      bestEffort(() => {
        const time = now()
        // The Space request already restored and used the same OAuth grant.
        // Count from request start, not the end of a potentially long transfer.
        if (calls > 0) markChecked(db, user.did, Math.floor(start / 1000))
        const previous = db.get(key)
        const transfer =
          status === 200 &&
          c.url.pathname.includes('/storage/') &&
          (req.method === 'PUT' ||
            req.method === 'POST' ||
            (req.method === 'GET' && !!result && (!Array.isArray(result) || result.length > 0)))
        if (transfer) db.set('activity:' + user.grant, time, 180 * 86400)
        const unresolved = previous?.error && !transfer && req.method === 'GET'
        db.set(key, {
          lastSuccess: unresolved ? previous.lastSuccess : time,
          error: unresolved ? previous.error : undefined,
          lastFailure: previous?.lastFailure,
          usage: store.usage,
          ...summary(store.state, time),
        })
      })
    return result
  } catch (error) {
    status = error instanceof Failure ? error.status : error instanceof SyntaxError ? 400 : 503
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
    throw error
  } finally {
    log({
      event: 'space',
      operation: req.method === 'GET' ? 'read' : 'write',
      calls,
      read_bytes,
      written_bytes,
      duration_ms: Date.now() - start,
      status,
    })
  }
}
