import { AsyncLocalStorage } from 'node:async_hooks'
import { sql, type Logger } from 'kysely'
import { Postgres, SQLite, type Database } from './persistence.ts'
import { Vault } from './vault.ts'
import { now } from './time.ts'

const emptyMetrics = () => ({ operations: 0, failures: 0, total_ms: 0, max_ms: 0 })

export class Store {
  private metrics = emptyMetrics()
  private vault = new Vault()
  private readonly driver: SQLite | Postgres
  private readonly current = new AsyncLocalStorage<{ db: Database; active: boolean }>()

  constructor(path: string) {
    if (path !== ':memory:' && !process.env.DB_ENCRYPTION_KEY)
      throw new Error('Persistent storage requires DB_ENCRYPTION_KEY')
    this.driver = /^postgres(ql)?:\/\//i.test(path)
      ? new Postgres(path, this.log)
      : new SQLite(path, this.log)
  }
  get backend() {
    return this.driver instanceof SQLite ? 'sqlite' : 'postgres'
  }
  get db() {
    if (!(this.driver instanceof SQLite)) throw new Error('Expected SQLite')
    return this.driver.db
  }
  async init() {
    if (this.driver instanceof Postgres) await this.driver.init()
  }
  close() {
    return this.driver.close()
  }
  locked<T>(key: string, fn: () => T | PromiseLike<T>): Promise<T> {
    return this.driver.locked(key, fn)
  }
  lockSignal() {
    return this.driver instanceof Postgres ? this.driver.checkLock() : undefined
  }
  takeMetrics() {
    const snapshot = this.metrics
    this.metrics = emptyMetrics()
    return snapshot
  }
  takeLockPressure() {
    if (!(this.driver instanceof Postgres)) throw new Error('Expected PostgreSQL')
    return this.driver.takePressure()
  }
  // Kysely logs each SQL operation, including transaction control, but not callback time.
  private log: Logger = ({ level, queryDurationMillis: elapsed }) => {
    if (level === 'error') this.metrics.failures++
    this.metrics.operations++
    this.metrics.total_ms += elapsed
    this.metrics.max_ms = Math.max(this.metrics.max_ms, elapsed)
  }
  private async query<T>(run: (db: Database) => Promise<T>): Promise<T> {
    const tx = this.current.getStore()
    if (!tx) return this.driver.session(run)
    if (!tx.active) throw new Error('Transaction already finished')
    if (this.driver instanceof Postgres) this.driver.checkLock()
    return run(tx.db)
  }
  async transaction<T>(run: () => Promise<T>, key?: string): Promise<T> {
    if (this.current.getStore()) throw new Error('Nested transaction')
    return this.driver.transaction(async (db) => {
      const tx = { db, active: true }
      try {
        const result = await this.current.run(tx, run)
        if (this.driver instanceof Postgres) this.driver.checkLock()
        return result
      } finally {
        tx.active = false
      }
    }, key)
  }
  get(k: string) {
    return this.read(k, this.backend === 'postgres' && !!this.current.getStore())
  }
  // Page by key, not offset: callers can delete matches during the scan.
  // Recheck matching candidates with get before mutating; never lock other owners.
  async *scan(start: string, end: string) {
    const size = 128
    let after: string | undefined
    for (;;) {
      const rows = await this.rows(start, end, size, after)
      for (const { k, v } of rows) yield { key: k, value: JSON.parse(this.vault.open(k, v)) }
      if (rows.length < size) return
      after = rows[rows.length - 1].k
    }
  }
  private read(k: string, lock: boolean, expires?: number) {
    return this.query(async (db) => {
      // Serialize check-then-create even when there's no row to lock yet.
      if (lock) await sql`SELECT pg_advisory_xact_lock(17490, hashtext(${k}))`.execute(db)
      let live = db.selectFrom('kv').select('v').where('k', '=', k).where('expires', '>', now())
      if (expires !== undefined) live = live.where('expires', '=', expires)
      const row = await (lock ? live.forUpdate() : live).executeTakeFirst()
      return row && JSON.parse(this.vault.open(k, row.v))
    })
  }
  async consume(k: string) {
    const row = await this.query((db) =>
      db
        .deleteFrom('kv')
        .where('k', '=', k)
        .where('expires', '>', now())
        .returning('v')
        .executeTakeFirst(),
    )
    return row && JSON.parse(this.vault.open(k, row.v))
  }
  async claim(k: string, value: unknown, ttl: number | 'permanent' = 315360000) {
    return this.write(k, value, ttl, true)
  }
  async set(k: string, value: unknown, ttl: number | 'permanent' = 315360000) {
    await this.write(k, value, ttl, false)
  }
  private write(k: string, value: unknown, ttl: number | 'permanent', claim: boolean) {
    const v = this.vault.seal(k, JSON.stringify(value))
    return this.query(async (db) => {
      const time = now()
      const expires = ttl === 'permanent' ? Number.MAX_SAFE_INTEGER : time + ttl
      const result = await db
        .insertInto('kv')
        .values({ k, v, expires })
        .onConflict((conflict) => {
          const update = conflict.column('k').doUpdateSet(({ ref }) => ({
            v: ref('excluded.v'),
            expires: ref('excluded.expires'),
          }))
          return claim ? update.where('kv.expires', '<=', time) : update
        })
        .executeTakeFirstOrThrow()
      return result.numInsertedOrUpdatedRows === 1n
    })
  }
  // Slide active grants at most daily; never revive a revoked or expired row.
  async renew(k: string, ttl: number) {
    const time = now()
    await this.query((db) =>
      db
        .updateTable('kv')
        .set({ expires: time + ttl })
        .where('k', '=', k)
        .where('expires', '>', time)
        .where('expires', '<=', time + ttl - 86400)
        .execute(),
    )
  }
  async del(k: string) {
    await this.query((db) => db.deleteFrom('kv').where('k', '=', k).execute())
  }
  async hasRecords() {
    return !!(await this.query((db) => db.selectFrom('kv').select('k').limit(1).executeTakeFirst()))
  }
  async prune() {
    await this.query((db) => db.deleteFrom('kv').where('expires', '<=', now()).execute())
  }
  async earliestExpiry(a: string, b: string) {
    const row = await this.query((db) =>
      db
        .selectFrom('kv')
        .select(db.fn.min('expires').as('expires'))
        .where('k', 'in', [a, b])
        .executeTakeFirstOrThrow(),
    )
    return Number(row.expires)
  }
  async keys(start: string, end: string) {
    const rows = await this.query((db) =>
      db
        .selectFrom('kv')
        .select('k')
        .where('k', '>=', start)
        .where('k', '<', end)
        .orderBy('k')
        .execute(),
    )
    return rows.map(({ k }) => k)
  }
  async liveKeys(kinds: string[]) {
    const kind =
      this.backend === 'sqlite'
        ? sql<string>`substr(k,1,instr(k,':')-1)`
        : sql<string>`split_part(k,':',1)`
    const rows = await this.query((db) =>
      db
        .selectFrom('kv')
        .select('k')
        .where('expires', '>', now())
        .where(kind, 'in', kinds.length ? kinds : sql<string>`(NULL)`)
        .execute(),
    )
    return rows.map(({ k }) => k)
  }
  async deleteRange(start: string, end: string) {
    await this.query((db) =>
      db.deleteFrom('kv').where('k', '>=', start).where('k', '<', end).execute(),
    )
  }
  private rows(start: string, end: string, limit: number, after?: string) {
    return this.query((db) =>
      db
        .selectFrom('kv')
        .select(['k', 'v'])
        .where('k', after === undefined ? '>=' : '>', after ?? start)
        .where('k', '<', end)
        .where('expires', '>', now())
        .orderBy('k')
        .limit(limit)
        .execute(),
    )
  }
  async page(start: string, end: string, limit: number) {
    const rows = await this.rows(start, end, limit + 1)
    const values = rows.slice(0, limit).map(({ k, v }) => JSON.parse(this.vault.open(k, v)))
    return { values, last: !limit || rows.length <= limit }
  }
  // The account lock lives on a different connection. Fence stale plans on
  // the data connection, using FOR UPDATE (SQLite: BEGIN IMMEDIATE).
  compareAndSwap<T>(key: string, expires: number, matches: (current: T) => boolean, next?: T) {
    return this.transaction(async () => {
      const current = await this.read(key, this.backend === 'postgres', expires)
      if (current === undefined || !matches(current) || expires <= now()) return false
      if (next === undefined) {
        await this.del(key)
        return true
      }
      return this.query(async (db) => {
        const change = db.updateTable('kv').set({ v: this.vault.seal(key, JSON.stringify(next)) })
        this.lockSignal()
        const row = await change
          .where('k', '=', key)
          .where('expires', '>', now())
          .returning('k')
          .executeTakeFirst()
        return !!row
      })
    })
  }
  async insertBounded(
    key: string,
    value: unknown,
    expires: number,
    limits: [start: string, end: string, max: number][],
  ): Promise<boolean> {
    if (this.backend === 'postgres' && !this.current.getStore())
      return this.transaction(() => this.insertBounded(key, value, expires, limits))
    return this.query(async (db) => {
      // The INSERT needs a fresh READ COMMITTED snapshot after acquiring the lock.
      if (this.backend === 'postgres') await sql`SELECT pg_advisory_xact_lock(17489, 2)`.execute(db)
      const time = now()
      const v = this.vault.seal(key, JSON.stringify(value))
      let row = db.selectNoFrom(({ val }) => [
        val(key).as('k'),
        val(v).as('v'),
        val(expires).as('expires'),
      ])
      for (const [start, end, max] of limits) {
        const count = db
          .selectFrom('kv')
          .select(db.fn.countAll<number>().as('n'))
          .where('k', '>=', start)
          .where('k', '<', end)
          .where('expires', '>', time)
        row = row.where(count, '<', max)
      }
      this.lockSignal()
      if (expires <= now()) return false
      const result = await db
        .insertInto('kv')
        .columns(['k', 'v', 'expires'])
        .expression(row)
        .executeTakeFirstOrThrow()
      return result.numInsertedOrUpdatedRows === 1n
    })
  }
  adapter(prefix: string, ttl?: number) {
    return {
      get: (k: string) => this.get(prefix + k),
      set: (k: string, v: unknown) => this.set(prefix + k, v, ttl),
      del: (k: string) => this.del(prefix + k),
    }
  }
}
