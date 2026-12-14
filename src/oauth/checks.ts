import type { Store } from '../core/store.ts'
import { now } from '../core/time.ts'

// Only a hint to skip redundant restores. The browser session still comes from
// the encrypted store on every request. Eviction or restart forces another check.
const checks = new WeakMap<Store, Map<string, number>>()

export function recentlyChecked(db: Store, did: string) {
  return (checks.get(db)?.get(did) ?? 0) > now() - 300
}

export function markChecked(db: Store, did: string, time = now()) {
  let entries = checks.get(db)
  if (!entries) checks.set(db, (entries = new Map()))
  if ((entries.get(did) ?? 0) >= time) return
  entries.delete(did)
  if (entries.size >= 4096) entries.delete(entries.keys().next().value!)
  entries.set(did, time)
}

export function forgetCheck(db: Store, did: string) {
  checks.get(db)?.delete(did)
}
