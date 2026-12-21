import { SyncConflictError } from '../../../packages/client/index.ts'
import { LibraryAccessError } from '../library-unlock.ts'

export class CollectionConflictError extends LibraryAccessError {
  constructor() {
    super('Sync changed. Refresh the collection before continuing.')
  }
}

export function safeCollectionError(error: unknown, signal: AbortSignal, fallback: string) {
  signal.throwIfAborted()
  if (error instanceof LibraryAccessError) return error
  return error instanceof SyncConflictError
    ? new CollectionConflictError()
    : new LibraryAccessError(fallback)
}
