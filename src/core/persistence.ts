import { AsyncLocalStorage } from 'node:async_hooks'
import { realpathSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import {
  Kysely,
  PostgresDialect,
  SqliteDialect,
  sql,
  type ColumnType,
  type Logger,
  type SqliteDatabase,
  type SqliteStatement,
} from 'kysely'
import { Pool, type PoolClient } from 'pg'
import { locked } from './lock.ts'

// pg returns BIGINT as a string, SQLite returns a number.
type Schema = { kv: { k: string; v: string; expires: ColumnType<number | string, number, number> } }
export type Database = Kysely<Schema>
type Work<T> = () => T | PromiseLike<T>

// SqliteDialect expects array bindings and a reader flag. node:sqlite uses
// variadic bindings and reports columns, including for writes with RETURNING.
function sqliteDatabase(db: DatabaseSync): SqliteDatabase {
  const cache = new Map<string, SqliteStatement>()
  return {
    close: () => db.close(),
    prepare(text) {
      const cached = cache.get(text)
      if (cached) return cached
      const stmt = db.prepare(text === 'begin' ? 'BEGIN IMMEDIATE' : text)
      const statement: SqliteStatement = {
        reader: stmt.columns().length > 0,
        all: (args) => stmt.all(...(args as SQLInputValue[])),
        run: (args) => stmt.run(...(args as SQLInputValue[])),
        iterate: (args) => stmt.iterate(...(args as SQLInputValue[])),
      }
      // Only liveKeys varies in shape. Cache up to 16 kinds plus the timestamp.
      if (text.split('?').length <= 18) cache.set(text, statement)
      return statement
    },
  }
}

// A synchronous SQLite busy wait on a second handle would block the event loop
// needed by the first handle's transaction. Queue by file, not just by handle.
const tails = new Map<string | symbol, Promise<void>>()

export class SQLite {
  readonly db: DatabaseSync
  private readonly file: string | symbol
  private readonly database: Database

  constructor(path: string, log: Logger) {
    this.db = new DatabaseSync(path)
    this.file = path === ':memory:' || !path ? Symbol() : realpathSync(path)
    this.db.exec(
      `PRAGMA trusted_schema=OFF;
       PRAGMA busy_timeout=5000;
       PRAGMA journal_mode=WAL;
       PRAGMA synchronous=FULL;
       CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT, expires INTEGER);
       CREATE INDEX IF NOT EXISTS expiry ON kv(expires)`,
    )
    this.database = new Kysely<Schema>({
      dialect: new SqliteDialect({ database: sqliteDatabase(this.db) }),
      log,
    })
  }

  async session<T>(run: (db: Database) => Promise<T>): Promise<T> {
    const previous = tails.get(this.file) ?? Promise.resolve()
    const result = previous.then(() => run(this.database))
    const tail = result.then(
      () => {},
      () => {},
    )
    tails.set(this.file, tail)
    try {
      return await result
    } finally {
      if (tails.get(this.file) === tail) tails.delete(this.file)
    }
  }

  locked = locked

  // BEGIN IMMEDIATE already serializes writers, regardless of key.
  transaction<T>(run: (db: Database) => Promise<T>) {
    return this.session((db) => db.transaction().execute(run))
  }

  async close() {
    // The handle is opened before Kysely initializes, even for an unused store.
    await this.session(async () => this.db.close())
  }
}

function pool(connectionString: string) {
  const connections = new Pool({
    connectionString,
    allowExitOnIdle: true,
    connectionTimeoutMillis: 5000,
    lock_timeout: 15000,
    statement_timeout: 30000,
    idle_in_transaction_session_timeout: 30000,
    query_timeout: 35000,
  })
  // pg removes disconnected idle clients automatically.
  connections.on('error', () => process.emitWarning('Idle PostgreSQL connection lost'))
  return connections
}

let nextSession = 0
type LockSession = {
  id: number
  client: PoolClient
  lost: AbortController
  holders: number
  release: () => void
}
type LockScope = { session: LockSession; key: string; signal: AbortSignal; parent?: LockScope }

export class Postgres {
  private activeLocks = 0
  private pressure = { lock_pool_max_ms: 0, lock_pool_failures: 0, lock_peak: 0 }

  takePressure() {
    const snapshot = this.pressure
    this.pressure = { lock_pool_max_ms: 0, lock_pool_failures: 0, lock_peak: this.activeLocks }
    return snapshot
  }
  private readonly database: Database
  private readonly locks: Pool
  private readonly holder = new AsyncLocalStorage<LockScope>()
  private ready?: Promise<void>

  constructor(url: string, log: Logger) {
    const data = pool(url)
    data.on('connect', (client) => {
      client.on('error', () => process.emitWarning('PostgreSQL connection lost'))
    })
    this.database = new Kysely<Schema>({
      dialect: new PostgresDialect({ pool: data }),
      log: (event) => {
        if (this.initialized) log(event)
      },
    })
    this.locks = pool(url)
  }
  private initialized = false

  init() {
    return (this.ready ??= this.migrate())
  }

  private async migrate() {
    await this.database.transaction().execute(async (db) => {
      // Serialize concurrent replica startup. Two-int keys are disjoint from
      // the bigint namespace used for application locks.
      await sql`SELECT pg_advisory_xact_lock(17489, 1)`.execute(db)
      await db.schema
        .createTable('kv')
        .ifNotExists()
        .addColumn('k', sql`text COLLATE "C"`, (column) => column.primaryKey())
        .addColumn('v', 'text', (column) => column.notNull())
        .addColumn('expires', 'bigint', (column) => column.notNull())
        .execute()
      await db.schema.createIndex('expiry').ifNotExists().on('kv').column('expires').execute()
    })
    this.initialized = true
  }

  checkLock() {
    const lock = this.holder.getStore()
    if (lock?.signal.aborted) throw new Error('PostgreSQL advisory lock lost')
    return lock?.signal
  }

  async session<T>(run: (db: Database) => Promise<T>): Promise<T> {
    await this.init()
    this.checkLock()
    return run(this.database)
  }

  transaction<T>(run: (db: Database) => Promise<T>, key?: string) {
    const execute = () =>
      this.session((db) =>
        db
          .transaction()
          .setIsolationLevel('read committed')
          .execute(async (trx) => {
            if (key !== undefined) {
              // Same namespace as session locks, but release atomically with commit/rollback.
              await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(trx)
              this.checkLock()
            }
            return run(trx)
          }),
      )
    // Queue before taking a data connection, including under Sync or SDK locks.
    return key === undefined ? execute() : locked('postgres:' + key, execute)
  }

  // Queue same-key callers before they can exhaust the separate lock pool.
  // Nested locks already have a slot: never queue them behind a pool waiter.
  async locked<T>(key: string, fn: Work<T>): Promise<T> {
    const parent = this.holder.getStore()
    if (parent) {
      this.checkLock()
      // Session locks are reentrant in PostgreSQL. Queue siblings locally,
      // but never wait on a lock held by this callback's own ancestry.
      for (let owner: LockScope | undefined = parent; owner; owner = owner.parent) {
        if (!owner.signal.aborted && owner.key === key)
          throw new Error('Recursive PostgreSQL advisory lock')
      }
      const { session } = parent
      // An OAuth refresh may outlive the caller's timeout. Pin the session
      // synchronously, before the outer lock can release its own reference.
      session.holders++
      try {
        return await locked(`postgres-session:${session.id}:${key}`, () =>
          this.withLock(session, key, fn),
        )
      } finally {
        session.release()
      }
    }
    return locked('postgres:' + key, () => this.acquire(key, fn))
  }

  private async acquire<T>(key: string, fn: Work<T>): Promise<T> {
    await this.init()
    const start = performance.now()
    let client: PoolClient
    try {
      client = await this.locks.connect()
    } catch (error) {
      this.pressure.lock_pool_failures++
      throw error
    } finally {
      this.pressure.lock_pool_max_ms = Math.max(
        this.pressure.lock_pool_max_ms,
        performance.now() - start,
      )
    }
    this.pressure.lock_peak = Math.max(this.pressure.lock_peak, ++this.activeLocks)
    const session = {
      id: ++nextSession,
      client,
      lost: new AbortController(),
      holders: 1,
      release: () => {
        if (--session.holders) return
        this.activeLocks--
        client.off('error', disconnected)
        client.release(session.lost.signal.aborted)
      },
    }
    const disconnected = () => session.lost.abort()
    client.on('error', disconnected)
    try {
      return await this.withLock(session, key, fn)
    } finally {
      session.release()
    }
  }

  private async withLock<T>(session: LockSession, key: string, fn: Work<T>): Promise<T> {
    if (session.lost.signal.aborted) throw new Error('PostgreSQL advisory lock lost')
    const { client } = session
    try {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [key])
    } catch (error) {
      session.lost.abort()
      throw error
    }
    // A nested refresh can outlive its caller. End only this scope on normal
    // release, but cancel every outstanding scope on a session disconnect.
    const released = new AbortController()
    const signal = AbortSignal.any([released.signal, session.lost.signal])
    const scope = { session, key, signal, parent: this.holder.getStore() }
    try {
      if (signal.aborted) throw new Error('PostgreSQL advisory lock lost')
      const result = await this.holder.run(scope, fn)
      if (signal.aborted) throw new Error('PostgreSQL advisory lock lost')
      return result
    } finally {
      released.abort()
      await this.unlock(session, key)
    }
  }

  private async unlock(session: LockSession, key: string) {
    if (session.lost.signal.aborted) throw new Error('PostgreSQL advisory lock lost')
    try {
      const result = await session.client.query(
        'SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS ok',
        [key],
      )
      if (!result.rows[0].ok) throw new Error('PostgreSQL advisory lock lost')
    } catch (error) {
      session.lost.abort()
      throw error
    }
  }

  async close() {
    await Promise.all([this.database.destroy(), this.locks.end()])
  }
}
