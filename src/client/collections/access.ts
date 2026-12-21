import { createSyncStorage } from '../../../packages/client/index.ts'
import type { Snapshot } from '../../../packages/client/types.ts'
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
  const { keys } = await openCollectionKeys(prepared, snapshot, signal, missingKeys)
  return { snapshot, keys }
}

export async function openCollectionKeys(
  prepared: PreparedUnlock,
  snapshot: Snapshot,
  signal: AbortSignal,
  missingKeys = 'No encryption keys found. Sync Firefox and try again.',
) {
  signal.throwIfAborted()
  const bundle = (await snapshot.getMany('crypto', ['keys'], { signal })).get('keys')
  signal.throwIfAborted()
  if (!bundle) throw new LibraryAccessError(missingKeys)
  const keys = await prepared.root.openKeys(bundle)
  signal.throwIfAborted()
  return { bundle, keys }
}
