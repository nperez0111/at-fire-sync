import * as v from 'valibot'
import { check, Failure, json, jsonObject, parse } from '../core/validation.ts'
import type { NodeOAuthClient } from '@atproto/oauth-client-node'

export type Call = (
  op: string,
  data: Record<string, unknown>,
  missing?: string,
  disconnect?: AbortSignal,
) => Promise<any>
export class ProviderFailure extends Failure {
  constructor(
    readonly reason: 'authorization' | 'quota' | 'rate' | 'unavailable',
    readonly providerStatus?: number,
  ) {
    super(503)
  }
}
async function deadline<T>(
  lock: AbortSignal | undefined,
  end: number,
  run: (signal: AbortSignal) => Promise<T>,
) {
  const budget = end - Date.now()
  check(!lock?.aborted && budget > 0, 503)
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const timer = setTimeout(cancel, Math.min(15000, budget))
  lock?.addEventListener('abort', cancel, { once: true })
  const cancelled = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Failure(503)), { once: true })
  })
  try {
    return await Promise.race([run(controller.signal), cancelled])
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
  const session = await deadline(lock, end, () => oauth.restore(did))
  check(session.did === did, 403)
  return async (op, data, missing, disconnect) => {
    const stop = lock && disconnect ? AbortSignal.any([lock, disconnect]) : (lock ?? disconnect)
    const response = await deadline(stop, end, async (signal) => {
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
      if ([401, 403, 429, 507].includes(response.status)) {
        void response.body?.cancel().catch(() => {})
        throw new ProviderFailure(
          response.status < 429 ? 'authorization' : response.status === 429 ? 'rate' : 'quota',
          response.status,
        )
      }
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
          cancel()
          check(false, 503)
        }
        chunks.push(value)
      }
      const result = parse(v.pipe(json, jsonObject), Buffer.concat(chunks).toString(), 503)
      if (!response.ok) {
        if (missing && result.error === missing) return null
        if (result.error === 'RateLimitExceeded') throw new ProviderFailure('rate', response.status)
        if (v.is(v.picklist(['QuotaExceeded', 'RepoTooLarge']), result.error))
          throw new ProviderFailure('quota', response.status)
        throw new ProviderFailure('unavailable', response.status)
      }
      return result
    })
    // Keep the per-call timeout, but renew the operation budget on progress.
    end = Date.now() + 45000
    return response
  }
}
