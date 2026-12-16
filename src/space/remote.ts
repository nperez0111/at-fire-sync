import * as v from 'valibot'
import type { RemoteFailure } from '../core/log.ts'
import { check, Failure, json, jsonObject, parse } from '../core/validation.ts'
import type { NodeOAuthClient } from '@atproto/oauth-client-node'

export type Call = (
  op: string,
  data: Record<string, unknown>,
  missing?: string,
  disconnect?: AbortSignal,
) => Promise<any>
export class ProviderFailure extends Failure {
  constructor(readonly reason: 'authorization' | 'quota' | 'rate' | 'unavailable') {
    super(503)
  }
}
// Match the rejection that escaped parallel reads without changing error identity
// or attaching any request data to exceptions.
const failures = new WeakMap<object, RemoteFailure>()
export function remoteFailure(error: unknown) {
  return error instanceof Error ? failures.get(error) : undefined
}

function network(error: unknown): RemoteFailure['remote_network'] {
  // Fetch and OAuth may wrap the underlying socket error. Never emit raw codes.
  for (let depth = 0; depth < 4 && error instanceof Error; depth++, error = error.cause) {
    if (!('code' in error)) continue
    switch (error.code) {
      case 'ENOTFOUND':
      case 'EAI_AGAIN':
        return 'dns'
      case 'ECONNRESET':
      case 'UND_ERR_SOCKET':
        return 'reset'
      case 'ECONNREFUSED':
        return 'refused'
      case 'ETIMEDOUT':
      case 'UND_ERR_CONNECT_TIMEOUT':
      case 'UND_ERR_HEADERS_TIMEOUT':
      case 'UND_ERR_BODY_TIMEOUT':
        return 'timeout'
      case 'EHOSTUNREACH':
      case 'ENETUNREACH':
        return 'unreachable'
    }
  }
}

function operation(op: string, key: unknown): RemoteFailure['remote_op'] {
  if (op === 'getSpace') return 'space'
  if (op === 'applyWrites') return 'writes'
  if (op !== 'getRecord') return 'other'
  if (key === 'generation') return 'generation'
  if (typeof key === 'string' && key.startsWith('head-')) return 'head'
  if (typeof key === 'string' && key.startsWith('chunk-')) return 'chunk'
  return 'record'
}

async function deadline<T>(
  lock: AbortSignal | undefined,
  end: number,
  trace: Omit<RemoteFailure, 'remote_ms'>,
  run: (signal: AbortSignal) => Promise<T>,
) {
  const start = Date.now()
  const budget = end - start
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const timer = setTimeout(cancel, Math.min(15000, budget))
  lock?.addEventListener('abort', cancel, { once: true })
  const cancelled = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Failure(503)), { once: true })
  })
  try {
    check(!lock?.aborted && budget > 0, 503)
    return await Promise.race([run(controller.signal), cancelled])
  } catch (error) {
    if (lock?.aborted) trace.remote_failure = 'cancelled'
    else if (budget <= 0 || controller.signal.aborted) trace.remote_failure = 'timeout'
    if (error instanceof Error)
      failures.set(error, {
        ...trace,
        remote_network: network(error),
        remote_ms: Date.now() - start,
      })
    throw error
  } finally {
    clearTimeout(timer)
    lock?.removeEventListener('abort', cancel)
  }
}
export async function remote(
  oauth: Pick<NodeOAuthClient, 'restore'>,
  did: string,
  lock?: AbortSignal,
): Promise<Call> {
  let end = Date.now() + 45000
  const session = await deadline(
    lock,
    end,
    { remote_op: 'restore', remote_failure: 'restore' },
    () => oauth.restore(did),
  )
  check(session.did === did, 403)
  return async (op, data, missing, disconnect) => {
    const stop = lock && disconnect ? AbortSignal.any([lock, disconnect]) : (lock ?? disconnect)
    const trace: Omit<RemoteFailure, 'remote_ms'> = {
      remote_op: operation(op, data.rkey),
      remote_failure: 'fetch',
    }
    const response = await deadline(stop, end, trace, async (signal) => {
      const get = op.startsWith('get') || op === 'listRecords'
      const query = get ? '?' + new URLSearchParams(data as Record<string, string>) : ''
      const response = await session.fetchHandler(
        `/xrpc/com.atproto.space.${op}${query}`,
        get
          ? { signal }
          : {
              signal,
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(data),
            },
      )
      trace.remote_status = response.status
      if ([401, 403, 429, 507].includes(response.status)) {
        trace.remote_failure = 'http'
        void response.body?.cancel().catch(() => {})
        throw new ProviderFailure(
          response.status < 429 ? 'authorization' : response.status === 429 ? 'rate' : 'quota',
        )
      }
      trace.remote_failure = 'body'
      const reader = response.body?.getReader()
      check(reader, 503)
      const cancel = () => {
        void reader.cancel().catch(() => {})
      }
      if (signal.aborted) {
        cancel()
        check(false, 503)
      }
      signal.addEventListener('abort', cancel, { once: true })
      const chunks: Uint8Array[] = []
      let bytes = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > 1000000) {
          trace.remote_failure = 'oversize'
          cancel()
          check(false, 503)
        }
        chunks.push(value)
      }
      trace.remote_failure = 'decode'
      const result = parse(v.pipe(json, jsonObject), Buffer.concat(chunks).toString(), 503)
      if (!response.ok) {
        trace.remote_failure = 'http'
        if (missing && result.error === missing) return null
        if (result.error === 'RateLimitExceeded') throw new ProviderFailure('rate')
        if (v.is(v.picklist(['QuotaExceeded', 'RepoTooLarge']), result.error))
          throw new ProviderFailure('quota')
        throw new ProviderFailure('unavailable')
      }
      return result
    })
    // Keep the per-call timeout, but renew the operation budget on progress.
    end = Date.now() + 45000
    return response
  }
}
