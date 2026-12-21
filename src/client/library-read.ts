import { SyncConflictError } from '../../packages/client/index.ts'

// Reopen once so partial pages never cross revisions. Never replay a write.
export function retryLibraryRead<Args extends unknown[], T>(
  signal: AbortSignal,
  load: (...args: Args) => Promise<T>,
  temporary?: (error: unknown) => boolean,
) {
  return async (...args: Args) => {
    signal.throwIfAborted()
    try {
      return await load(...args)
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof SyncConflictError) && !temporary?.(error)) throw error
      return load(...args)
    }
  }
}
