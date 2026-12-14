import type { Store } from '../core/shared.ts'

// Share only outstanding work; persisted cache entries have their own lifetimes.
export function perAccount<T>() {
  const stores = new WeakMap<Store, Map<string, Promise<T>>>()
  return (db: Store, did: string, run: () => Promise<T>) => {
    let pending = stores.get(db)
    if (!pending) stores.set(db, (pending = new Map()))
    const current = pending.get(did)
    if (current) return current
    const task = run().finally(() => pending.delete(did))
    pending.set(did, task)
    return task
  }
}
