import { keys } from '../core/keys.ts'
import type { Store } from '../core/store.ts'

// Serialize short local read-modify-write operations, including absent rows.
// Take this after link, sync or SDK locks. Never wait for remote I/O inside it.
export function accountTransaction<T>(db: Store, did: string, run: () => Promise<T>) {
  return db.locked(keys.at(did), () => db.transaction(run))
}
