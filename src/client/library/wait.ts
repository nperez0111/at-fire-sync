// Crypto and IndexedDB promises can outlive a view. Release the waiter on
// abort; the producer remains responsible for guarding any late side effects.
export async function whileActive<T>(signal: AbortSignal, work: () => Promise<T>) {
  if (signal.aborted) return
  const stopped = Promise.withResolvers<undefined>()
  const cancel = () => stopped.resolve(undefined)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await Promise.race([work(), stopped.promise])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
