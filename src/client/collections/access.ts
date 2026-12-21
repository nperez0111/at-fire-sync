import { createSyncStorage, type SyncStorageOptions } from '../../../packages/client/index.ts'
import type { ImportedRecoveryKey, Snapshot } from '../../../packages/client/types.ts'
import { LibraryAccessError, scopedOptions, type PreparedUnlock } from '../library-unlock.ts'

export async function openCollection(
  prepared: PreparedUnlock,
  scope: 'clients' | 'passwords' | { collection: 'tabs' },
  signal: AbortSignal,
  lock: (message: string) => void,
  missingKeys: string,
) {
  signal.throwIfAborted()
  const storage = createSyncStorage(scopedOptions(prepared, scope, signal, lock))
  const snapshot = await storage.open(prepared.root.keyId, { signal })
  const { keys } = await openCollectionKeys(
    prepared.root,
    snapshot,
    signal,
    () => new LibraryAccessError(missingKeys),
  )
  return { snapshot, keys }
}

export async function openCollectionKeys(
  root: ImportedRecoveryKey,
  snapshot: Snapshot,
  signal: AbortSignal,
  missingKeys = (): Error =>
    new LibraryAccessError('No encryption keys found. Sync Firefox and try again.'),
  invalidate?: () => Promise<void>,
) {
  signal.throwIfAborted()
  const bundle = (await snapshot.getMany('crypto', ['keys'], { signal })).get('keys')
  signal.throwIfAborted()
  try {
    if (!bundle) throw missingKeys()
    const keys = await root.openKeys(bundle)
    signal.throwIfAborted()
    return { bundle, keys }
  } catch (error) {
    signal.throwIfAborted()
    await invalidate?.()
    throw error
  }
}

const countHeaders = {
  bookmarks: 'X-Bookmark-Count',
  spaces: 'X-Zen-Count',
  history: 'X-History-Count',
}

// Capture the count from the same metadata response that pins the revision.
export async function openCountedSnapshot(
  options: SyncStorageOptions,
  collection: keyof typeof countHeaders,
  keyId: string,
  signal: AbortSignal,
  progress?: (loaded: number, total?: number) => void,
): Promise<{ snapshot: Snapshot; count: number | undefined }> {
  let count: number | undefined
  const storage = createSyncStorage({
    ...options,
    async request(path, init) {
      const response = await options.request(path, init)
      if (path === '/info/collections' && response.ok) {
        signal.throwIfAborted()
        const total = response.headers.get(countHeaders[collection])
        count =
          total === null || (collection === 'history' && !/^\d+$/.test(total))
            ? undefined
            : Number(total)
        progress?.(0, count)
      }
      return response
    },
  })
  const snapshot = await storage.open(keyId, { signal })
  return { snapshot, count }
}
