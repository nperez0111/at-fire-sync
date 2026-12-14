import { log } from '../core/log.ts'
import { check, Failure } from '../core/validation.ts'
import type { RequestContext } from '../http/context.ts'
import type { Call } from '../space/remote.ts'
import { open } from '../space/publish.ts'
import type { SyncStore } from '../space/snapshot.ts'
import { recordSuccess, recordFailure } from './diagnostics.ts'

// Invoked inside the per-account lock. Parallel Firefox requests waiting
// on one account must not reserve multiple full snapshots (see docs/load.md).
let activeSnapshots = 0

export async function withSpace(
  c: RequestContext,
  user: { did: string; kid: string; generation: string; grant: string },
  run: (store: SyncStore) => Promise<unknown>,
) {
  const { oauth, getRemote, req, res } = c
  const start = Date.now()
  let calls = 0,
    read_bytes = 0,
    written_bytes = 0,
    status = 503
  check(activeSnapshots < 3, 503)
  activeSnapshots++
  try {
    const request = await getRemote(oauth, user.did)
    if (c.timings) c.timings.restore = Date.now() - start
    const measured: Call = async (op, data, missing) => {
      calls++
      if (!op.startsWith('get')) written_bytes += Buffer.byteLength(JSON.stringify(data))
      const started = performance.now()
      let response
      try {
        response = await request(op, data, missing)
      } finally {
        if (c.timings) {
          const duration = performance.now() - started
          c.timings.space = (c.timings.space ?? 0) + duration
          if (op === 'applyWrites') c.timings.publish = (c.timings.publish ?? 0) + duration
        }
      }
      if (response) read_bytes += Buffer.byteLength(JSON.stringify(response))
      return response
    }
    const opening = performance.now()
    const store = await open(measured, user.did, user.kid, user.generation)
    if (c.timings) c.timings.snapshot = performance.now() - opening
    const result = await run(store)
    status = res.statusCode
    const saving = performance.now()
    recordSuccess(c, user, store, result, calls ? Math.floor(start / 1000) : undefined)
    if (c.timings) c.timings.diagnostics = performance.now() - saving
    return result
  } catch (error) {
    status = error instanceof Failure ? error.status : error instanceof SyntaxError ? 400 : 503
    recordFailure(c, user.did, status, error)
    throw error
  } finally {
    activeSnapshots--
    log({
      event: 'space',
      operation: req.method === 'GET' ? 'read' : 'write',
      auth_ms: Math.round(c.timings?.auth ?? 0),
      diagnostics_ms: Math.round(c.timings?.diagnostics ?? 0),
      queue_ms: Math.round(c.timings?.queue ?? 0),
      restore_ms: Math.round(c.timings?.restore ?? 0),
      snapshot_ms: Math.round(c.timings?.snapshot ?? 0),
      publish_ms: Math.round(c.timings?.publish ?? 0),
      calls,
      read_bytes,
      written_bytes,
      duration_ms: Date.now() - start,
      status,
    })
  }
}
