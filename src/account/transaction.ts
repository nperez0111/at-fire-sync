import { keys } from '../core/keys.ts'
import type { Store } from '../core/store.ts'

// Serialize Space work with link changes, reset and device revocation.
export function withSyncLock<T>(db: Store, did: string, run: () => Promise<T>) {
  return db.locked('sync:' + did, run)
}

// Take this after Sync or SDK locks. Never wait for remote I/O inside it.
export function accountTransaction<T>(db: Store, did: string, run: () => Promise<T>) {
  return db.transaction(run, keys.at(did))
}
