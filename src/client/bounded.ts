// Aborting prevents a late write, but a stalled storage open may never settle.
export async function bounded<T>(signal: AbortSignal, work: () => Promise<T>) {
  signal.throwIfAborted()
  const cancelled = Promise.withResolvers<never>()
  const abort = () => cancelled.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await Promise.race([work(), cancelled.promise])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
