import { statSync } from 'node:fs'
import { log } from './log.ts'
import type { Store } from './store.ts'

// Sample physical allocation, not uncheckpointed frames. Never force a checkpoint
// just to collect metrics: it could contend with a writer or a live backup.
export async function maintain(db: Store, path: string) {
  try {
    await db.prune()
    if (db.backend === 'postgres') {
      log({ event: 'postgres', ...db.takeMetrics(), ...db.takeLockPressure() })
      return
    }
    const memory = path === ':memory:'
    const db_bytes = memory ? 0 : statSync(path).size
    const wal_bytes = memory ? 0 : (statSync(`${path}-wal`, { throwIfNoEntry: false })?.size ?? 0)
    log({ event: 'sqlite', db_bytes, wal_bytes, ...db.takeMetrics() })
  } catch {
    log({
      event:
        db.backend === 'postgres' ? 'postgres_maintenance_failed' : 'sqlite_maintenance_failed',
    })
  }
}
