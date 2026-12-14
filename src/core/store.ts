import { DatabaseSync } from 'node:sqlite'
import { Vault } from './vault.ts'
import { now } from './time.ts'
export class Store {
  vault = new Vault()
  db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(
      'PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT, expires INTEGER); CREATE INDEX IF NOT EXISTS expiry ON kv(expires)',
    )
  }
  get(k: string) {
    const row = this.db.prepare('SELECT v FROM kv WHERE k=? AND expires>?').get(k, now())
    return row && JSON.parse(this.vault.open(k, String(row.v)))
  }
  set(k: string, value: unknown, ttl = 315360000) {
    this.db
      .prepare('INSERT OR REPLACE INTO kv VALUES(?,?,?)')
      .run(k, this.vault.seal(k, JSON.stringify(value)), now() + ttl)
  }
  // Slide active grants at most daily; never revive a revoked or expired row.
  renew(k: string, ttl: number) {
    const time = now()
    this.db
      .prepare('UPDATE kv SET expires=? WHERE k=? AND expires>? AND expires<=?')
      .run(time + ttl, k, time, time + ttl - 86400)
  }
  del(k: string) {
    this.db.prepare('DELETE FROM kv WHERE k=?').run(k)
  }
  adapter(prefix: string, ttl?: number) {
    return {
      get: async (k: string) => this.get(prefix + k),
      set: async (k: string, v: unknown) => this.set(prefix + k, v, ttl),
      del: async (k: string) => this.del(prefix + k),
    }
  }
}
