import { check, Failure, type Context } from '../core/shared.ts'

export type Call = (op: string, data: Record<string, unknown>, missing?: string) => Promise<any>
async function deadline<T>(run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Failure(503))
      controller.abort()
    }, 15000)
  })
  try {
    return await Promise.race([run(controller.signal), timeout])
  } finally {
    clearTimeout(timer!)
  }
}
export async function remote(oauth: Context['oauth'], did: string): Promise<Call> {
  const session = await deadline(() => oauth.restore(did))
  check(session.did === did, 403)
  return (op, data, missing) =>
    deadline(async (signal) => {
      const get = op.startsWith('get')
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
      let result
      try {
        result = JSON.parse(Buffer.concat(chunks).toString())
      } catch {
        check(false, 503)
      }
      check(result && typeof result === 'object' && !Array.isArray(result), 503)
      if (!response.ok) {
        if (missing && result.error === missing) return null
        console.error('Space request failed', op, response.status, result.error)
        check(false, 503)
      }
      return result
    })
}
