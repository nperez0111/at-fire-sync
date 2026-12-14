import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { Vault } from './vault.ts'
import { keys } from './keys.ts'
import { now } from './time.ts'

const emptyMetrics = () => ({ operations: 0, failures: 0, total_ms: 0, max_ms: 0 })

export class Store {
  private metrics = emptyMetrics()
  private vault = new Vault()
  private statements = new Map<string, StatementSync>()
  db: DatabaseSync
  constructor(path: string) {
    if (path !== ':memory:' && !process.env.DB_ENCRYPTION_KEY)
      throw new Error('Persistent storage requires DB_ENCRYPTION_KEY')
    this.db = new DatabaseSync(path)
    this.db.exec(
      `PRAGMA trusted_schema=OFF;
       PRAGMA busy_timeout=5000;
       PRAGMA journal_mode=WAL;
       PRAGMA synchronous=FULL;
       CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT, expires INTEGER);
       CREATE INDEX IF NOT EXISTS expiry ON kv(expires)`,
    )
  }
  takeMetrics() {
    const snapshot = this.metrics
    this.metrics = emptyMetrics()
    return snapshot
  }
  // Measure one SQL call including any preparation, never the transaction callback.
  private measure<T>(execute: () => T): T {
    const start = performance.now()
    try {
      return execute()
    } catch (error) {
      this.metrics.failures++
      throw error
    } finally {
      const elapsed = performance.now() - start
      this.metrics.operations++
      this.metrics.total_ms += elapsed
      this.metrics.max_ms = Math.max(this.metrics.max_ms, elapsed)
    }
  }
  private prepare(sql: string) {
    const cached = this.statements.get(sql)
    if (cached) return cached
    const statement = this.db.prepare(sql)
    this.statements.set(sql, statement)
    return statement
  }
  private run(sql: string, ...args: (string | number)[]) {
    return this.measure(() => this.prepare(sql).run(...args))
  }
  private one(sql: string, ...args: (string | number)[]) {
    return this.measure(() => this.prepare(sql).get(...args))
  }
  private all(sql: string, ...args: (string | number)[]) {
    return this.measure(() => this.prepare(sql).all(...args))
  }
  get(k: string) {
    const row = this.one('SELECT v FROM kv WHERE k=? AND expires>?', k, now())
    return row && JSON.parse(this.vault.open(k, String(row.v)))
  }
  set(k: string, value: unknown, ttl: number | 'permanent' = 315360000) {
    this.run(
      'INSERT OR REPLACE INTO kv VALUES(?,?,?)',
      k,
      this.vault.seal(k, JSON.stringify(value)),
      ttl === 'permanent' ? Number.MAX_SAFE_INTEGER : now() + ttl,
    )
  }
  // Slide active grants at most daily; never revive a revoked or expired row.
  renew(k: string, ttl: number) {
    const time = now()
    this.run(
      'UPDATE kv SET expires=? WHERE k=? AND expires>? AND expires<=?',
      time + ttl,
      k,
      time,
      time + ttl - 86400,
    )
  }
  del(k: string) {
    this.run('DELETE FROM kv WHERE k=?', k)
  }
  hasRecords() {
    return !!this.one('SELECT 1 FROM kv LIMIT 1')
  }
  prune() {
    this.run('DELETE FROM kv WHERE expires<=?', now())
  }
  // An async callback must never release the transaction before its work finishes.
  transaction(run: () => undefined) {
    this.measure(() => this.db.exec('BEGIN IMMEDIATE'))
    try {
      run()
      this.measure(() => this.db.exec('COMMIT'))
    } catch (error) {
      this.measure(() => this.db.exec('ROLLBACK'))
      throw error
    }
  }
  earliestExpiry(a: string, b: string) {
    const row = this.one('SELECT min(expires) AS expires FROM kv WHERE k IN (?,?)', a, b)
    return Number(row?.expires)
  }
  keys(start: string, end: string) {
    return this.all('SELECT k FROM kv WHERE k>=? AND k<?', start, end).map((row) => String(row.k))
  }
  liveKeys(kinds: string[]) {
    const slots = kinds.map(() => '?').join(',')
    // Only this query varies in shape. Keep at most 17 variants, including IN ().
    const sql = `SELECT k FROM kv WHERE expires > ? AND
      substr(k,1,instr(k,':')-1) IN (${slots})`
    const rows =
      kinds.length <= 16
        ? this.all(sql, now(), ...kinds)
        : this.measure(() => this.db.prepare(sql).all(now(), ...kinds))
    return rows.map((row) => String(row.k))
  }
  deleteRange(start: string, end: string) {
    this.run('DELETE FROM kv WHERE k>=? AND k<?', start, end)
  }
  page(start: string, end: string, limit: number) {
    const rows = this.all(
      'SELECT k,v FROM kv WHERE k>=? AND k<? AND expires>? ORDER BY k LIMIT ?',
      start,
      end,
      now(),
      limit + 1,
    )
    const values = rows
      .slice(0, limit)
      .map(({ k, v }) => JSON.parse(this.vault.open(String(k), String(v))))
    return { values, last: !limit || rows.length <= limit }
  }
  // Both caps must be tested by the insert itself, including across key rotations.
  reserveBatch(key: string, owner: string, value: { expires: number }) {
    const result = this.run(
      `INSERT INTO kv(k,v,expires)
            SELECT ?,?,? WHERE (SELECT count(*) FROM kv WHERE k GLOB ? AND expires>?) < 8
            AND (SELECT count(*) FROM kv WHERE k GLOB ? AND expires>?) < 128`,
      key,
      this.vault.seal(key, JSON.stringify(value)),
      value.expires,
      owner + '*',
      now(),
      keys.batchPrefix + '*',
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
