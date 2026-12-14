import { statSync } from 'node:fs'
import { log } from './log.ts'
import type { Store } from './store.ts'

// Sample physical allocation, not uncheckpointed frames. Never force a checkpoint
// just to collect metrics: it could contend with a writer or a live backup.
export function maintain(db: Store, path: string) {
  try {
    db.prune()
    const memory = path === ':memory:'
    const db_bytes = memory ? 0 : statSync(path).size
    const wal_bytes = memory ? 0 : (statSync(`${path}-wal`, { throwIfNoEntry: false })?.size ?? 0)
    log({ event: 'sqlite', db_bytes, wal_bytes, ...db.takeMetrics() })
  } catch {
    log({ event: 'sqlite_maintenance_failed' })
  }
}
