// Bound the bytes actually delivered, even for compressed or chunked bodies.
// Callers decide how to report a missing or oversized body.
export async function boundedBytes(
  body: ReadableStream<Uint8Array> | null,
  max: number,
  signal?: AbortSignal,
) {
  if (!body) return
  const reader = body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    let bytes = 0
    let raw = new Uint8Array(Math.min(max, 4096))
    for (;;) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) return raw.subarray(0, bytes)
      const end = bytes + value.length
      if (end > max) return
      if (end > raw.length) {
        const grown = new Uint8Array(Math.min(max, Math.max(end, 2 * raw.length)))
        grown.set(raw)
        raw = grown
      }
      raw.set(value, bytes)
      bytes = end
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    cancel()
  }
}
