import { DatabaseSync } from 'node:sqlite'
import { Vault } from './vault.ts'
import { now } from './time.ts'
export class Store {
  private vault = new Vault()
  db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(
      `PRAGMA busy_timeout=5000;
       PRAGMA journal_mode=WAL;
       PRAGMA synchronous=FULL;
       CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT, expires INTEGER);
       CREATE INDEX IF NOT EXISTS expiry ON kv(expires)`,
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
  health() {
    this.db.prepare('SELECT 1 FROM kv LIMIT 1').get()
  }
  prune() {
    this.db.prepare('DELETE FROM kv WHERE expires<=?').run(now())
  }
  // An async callback must never release the transaction before its work finishes.
  transaction(run: () => undefined) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      run()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  earliestExpiry(a: string, b: string) {
    const row = this.db.prepare('SELECT min(expires) AS expires FROM kv WHERE k IN (?,?)').get(a, b)
    return Number(row?.expires)
  }
  keys(start: string, end: string) {
    return this.db
      .prepare('SELECT k FROM kv WHERE k>=? AND k<?')
      .all(start, end)
      .map((row) => String(row.k))
  }
  liveKeys(kinds: string[]) {
    const slots = kinds.map(() => '?').join(',')
    return this.db
      .prepare(`SELECT k FROM kv WHERE expires > ? AND
      substr(k,1,instr(k,':')-1) IN (${slots})`)
      .all(now(), ...kinds)
      .map((row) => String(row.k))
  }
  deleteRange(start: string, end: string) {
    this.db.prepare('DELETE FROM kv WHERE k>=? AND k<?').run(start, end)
  }
  page(start: string, end: string, limit: number) {
    const rows = this.db
      .prepare('SELECT k,v FROM kv WHERE k>=? AND k<? AND expires>? ORDER BY k LIMIT ?')
      .all(start, end, now(), limit + 1)
    const values = rows
      .slice(0, limit)
      .map(({ k, v }) => JSON.parse(this.vault.open(String(k), String(v))))
    return { values, last: !limit || rows.length <= limit }
  }
  // Both caps must be tested by the insert itself, including across key rotations.
  reserveBatch(key: string, owner: string, value: { expires: number }) {
    const result = this.db
      .prepare(`INSERT INTO kv(k,v,expires)
            SELECT ?,?,? WHERE (SELECT count(*) FROM kv WHERE k GLOB ? AND expires>?) < 8
            AND (SELECT count(*) FROM kv WHERE k GLOB 'batch:*' AND expires>?) < 128`)
      .run(
        key,
        this.vault.seal(key, JSON.stringify(value)),
        value.expires,
        owner + '*',
        now(),
        now(),
      )
    return result.changes === 1
  }
  adapter(prefix: string, ttl?: number) {
    return {
      get: async (k: string) => this.get(prefix + k),
      set: async (k: string, v: unknown) => this.set(prefix + k, v, ttl),
      del: async (k: string) => this.del(prefix + k),
    }
  }
}
