import { log, type SnapshotReads } from '../core/log.ts'
import { Failure } from '../core/validation.ts'
import type { RequestContext } from '../http/context.ts'
import { measureOAuth, restoreMetrics } from '../oauth/restore.ts'
import { ProviderFailure, remoteFailure, type Call } from '../space/remote.ts'
import { open } from '../space/publish.ts'
import type { Selection } from '../space/snapshot.ts'
import { recordSuccess, recordFailure } from './diagnostics.ts'

// Bound concurrent collection scans independently of metadata requests.
let activeCollections = 0
export type Space = Awaited<ReturnType<typeof open>>

function workload({ req, url }: RequestContext, selection: Selection) {
  if (selection.clear) return 'clear'
  if (!selection.readOnly)
    return req.method === 'POST' || (selection.ids && selection.ids.length > 1)
      ? 'batch'
      : 'mutation'
  if (selection.ids) return selection.ids.length > 1 ? 'scattered' : 'point'
  if (!selection.stream) return 'metadata'
  const q = url.searchParams
  return q.has('newer') || q.has('older') || q.has('limit') || q.has('offset') ? 'range' : 'restore'
}

export async function withSpace(
  c: RequestContext,
  user: { did: string; kid: string; generation: string; grant?: string },
  selection: Selection,
  run: (store: Space) => Promise<unknown>,
) {
  const { oauth, getRemote, res } = c
  let chunk_gets = 0
  let provider_failure: ProviderFailure['reason'] | undefined
  let stage: 'restore' | 'snapshot' | 'execute' | 'diagnostics' = 'restore'
  let failure
  let usage: Space['usage'] | undefined
  const start = Date.now()
  let calls = 0,
    read_bytes = 0,
    written_bytes = 0,
    status = 503
  let reserved = false
  let collectionBusy = false
  const restore = restoreMetrics()
  const publish = selection.readOnly ? undefined : restoreMetrics()
  const reads: SnapshotReads = {}
  const writes = { publish_calls: 0, publish_creates: 0, publish_updates: 0, publish_deletes: 0 }
  let headers = 0
  let body = 0
  try {
    const request = await measureOAuth('restore', restore, () => getRemote(oauth, user.did))
    if (c.timings) c.timings.restore = Date.now() - start
    stage = 'snapshot'
    const measured: Call = async (op, data, missing, signal) => {
      c.db.lockSignal()
      calls++
      if (op === 'getRecord' && String(data.rkey).startsWith('chunk-')) chunk_gets++
      if (!op.startsWith('get')) written_bytes += Buffer.byteLength(JSON.stringify(data))
      const timing: { headersAt?: number } | undefined = op === 'applyWrites' ? {} : undefined
      if (timing) {
        writes.publish_calls++
        // Count attempted operations (at most 200 per call), including staging and cleanup.
        if (Array.isArray(data.writes))
          for (const write of data.writes) {
            if (write?.$type === 'com.atproto.space.applyWrites#create') writes.publish_creates++
            else if (write?.$type === 'com.atproto.space.applyWrites#update')
              writes.publish_updates++
            else if (write?.$type === 'com.atproto.space.applyWrites#delete')
              writes.publish_deletes++
          }
      }
      const started = performance.now()
      let response
      try {
        const disconnect = selection.stream ? res.signal : undefined
        const stop =
          signal && disconnect ? AbortSignal.any([signal, disconnect]) : (signal ?? disconnect)
        const send = () => request(op, data, missing, stop, timing)
        response = timing && publish ? await measureOAuth('publish', publish, send) : await send()
      } finally {
        if (c.timings) {
          const ended = performance.now()
          const duration = ended - started
          c.timings.space = (c.timings.space ?? 0) + duration
          // An expected missing record resolves to null; a thrown call leaves response unset.
          if (stage === 'snapshot' && response !== undefined) {
            const ms = Math.round(duration)
            if (op === 'getSpace') reads.snapshot_policy_ms = ms
            else if (op === 'getRecord' && data.rkey === 'generation')
              reads.snapshot_generation_ms = ms
            else if (op === 'getRecord' && String(data.rkey).startsWith('head-'))
              reads.snapshot_head_ms = ms
          }
          if (timing) {
            c.timings.publish = (c.timings.publish ?? 0) + duration
            // Includes OAuth and upload until fetchHandler resolves or fails.
            const boundary = timing.headersAt ?? ended
            headers += boundary - started
            body += ended - boundary
          }
        }
      }
      if (response) read_bytes += Buffer.byteLength(JSON.stringify(response))
      return response
    }
    const opening = performance.now()
    const store = await open(measured, user.did, user.kid, user.generation, {
      ...selection,
      beforeLoad(...args) {
        if (selection.beforeLoad?.(...args) === false) return false
        if (selection.collection && !selection.clear) {
          if (activeCollections >= 3) {
            collectionBusy = true
            throw new Failure(503)
          }
          activeCollections++
          reserved = true
        }
        return true
      },
    })
    usage = store.usage
    if (c.timings) c.timings.snapshot = performance.now() - opening
    stage = 'execute'
    const result = await run(store)
    c.db.lockSignal()
    status = res.statusCode
    stage = 'diagnostics'
    const saving = performance.now()
    // Account previews are not Firefox device activity.
    if (user.grant)
      await recordSuccess(
        c,
        { did: user.did, grant: user.grant },
        store,
        result,
        calls ? Math.floor(start / 1000) : undefined,
      )
    if (c.timings) c.timings.diagnostics = performance.now() - saving
    c.db.lockSignal()
    return result
  } catch (error) {
    if (c.timings && stage === 'restore') c.timings.restore = Date.now() - start
    if (c.timings && stage === 'snapshot')
      c.timings.snapshot = Date.now() - start - (c.timings.restore ?? 0)
    failure = { failure_stage: stage, ...remoteFailure(error) }
    if (error instanceof ProviderFailure) provider_failure = error.reason
    status = error instanceof Failure ? error.status : error instanceof SyntaxError ? 400 : 503
    if (user.grant) await recordFailure(c, user.did, status, error)
    throw error
  } finally {
    if (reserved) activeCollections--
    log({
      event: 'space',
      ...(collectionBusy ? { collection_busy: true as const } : {}),
      operation: selection.readOnly ? 'read' : 'write',
      workload: workload(c, selection),
      chunk_gets,
      provider_failure,
      ...failure,
      ...usage?.verification,
      cleanup_calls: usage?.cleanup?.calls ?? 0,
      cleanup_incomplete: usage?.cleanup?.incomplete ?? false,
      auth_ms: Math.round(c.timings?.auth ?? 0),
      diagnostics_ms: Math.round(c.timings?.diagnostics ?? 0),
      queue_ms: Math.round(c.timings?.queue ?? 0),
      restore_ms: Math.round(c.timings?.restore ?? 0),
      ...restore,
      snapshot_ms: Math.round(c.timings?.snapshot ?? 0),
      ...reads,
      publish_ms: Math.round(c.timings?.publish ?? 0),
      publish_headers_ms: Math.round(headers),
      publish_body_ms: Math.round(body),
      ...(publish && {
        publish_fetches: publish.restore_fetches,
        publish_fetch_max_ms: publish.restore_fetch_max_ms,
        publish_fetch_rejected: publish.restore_fetch_rejected,
        publish_fetch_non_2xx: publish.restore_fetch_non_2xx,
        publish_fetch_pending: publish.restore_fetch_pending,
      }),
      ...writes,
      calls,
      read_bytes,
      written_bytes,
      duration_ms: Date.now() - start,
      status,
    })
  }
}
