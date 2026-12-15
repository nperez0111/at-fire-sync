import { expect, test, vi } from 'vitest'
import { Store } from '../src/core/store.ts'
import { reserveBatch } from '../src/sync/batch.ts'

test('each store disables trusted schema and reuses statements across rollback', async () => {
  const store = new Store(':memory:')
  const other = new Store(':memory:')
  try {
    for (const instance of [store, other]) {
      await instance.init()
      expect(instance.db.prepare('PRAGMA trusted_schema').get()?.trusted_schema).toBe(0)
    }
    const prepare = vi.spyOn(store.db, 'prepare')
    await store.set('a', 1)
    expect(await store.get('a')).toBe(1)
    await expect(
      store.transaction(async () => {
        await store.set('a', 2)
        expect(await store.get('a')).toBe(2)
        throw new Error('abort')
      }),
    ).rejects.toThrow('abort')
    await store.set('b', 3)
    expect(await store.get('a')).toBe(1)
    expect(await store.get('b')).toBe(3)
    expect(await other.get('a')).toBeUndefined()
    // Transaction control can also use prepared statements.
    const data = prepare.mock.calls.filter(([sql]) => sql.includes('kv'))
    expect(data).toHaveLength(2)
  } finally {
    await store.close()
    await other.close()
  }
})

test('a concurrent write survives rollback of a suspended SQLite transaction', async () => {
  const store = new Store(':memory:')
  try {
    let start!: () => void
    let release!: () => void
    const started = new Promise<void>((resolve) => (start = resolve))
    const pending = new Promise<void>((resolve) => (release = resolve))
    const transaction = store.transaction(async () => {
      await store.set('temporary', 1)
      start()
      await pending
      throw new Error('abort')
    })
    await started
    const write = store.set('independent', 2)
    release()
    await expect(transaction).rejects.toThrow('abort')
    await write
    expect(await store.get('temporary')).toBeUndefined()
    expect(await store.get('independent')).toBe(2)
  } finally {
    await store.close()
  }
})

test('only one caller can claim or consume a live key, even after expiry', async () => {
  const store = new Store(':memory:')
  try {
    await store.set('ticket', 'expired', -1)
    expect(await store.consume('ticket')).toBeUndefined()
    const attempts = ['first', 'second']
    const claimed = await Promise.all(attempts.map((value) => store.claim('ticket', value, 60)))
    expect(claimed.filter(Boolean)).toHaveLength(1)
    const consumed = await Promise.all([store.consume('ticket'), store.consume('ticket')])
    expect(consumed).toContain(attempts[claimed.indexOf(true)])
    expect(consumed).toContain(undefined)
    expect(await store.get('ticket')).toBeUndefined()
  } finally {
    await store.close()
  }
})

test('liveKeys rebinds kinds by arity without retaining large statements', async () => {
  const store = new Store(':memory:')
  try {
    await store.set('a:1', true)
    await store.set('b:2', true)
    await store.set('b:expired', true, -1)
    const prepare = vi.spyOn(store.db, 'prepare')
    expect(await store.liveKeys([])).toEqual([])
    expect(await store.liveKeys(['a'])).toEqual(['a:1'])
    expect(await store.liveKeys(['b'])).toEqual(['b:2'])
    expect((await store.liveKeys(['a', 'b'])).sort()).toEqual(['a:1', 'b:2'])
    expect(prepare).toHaveBeenCalledTimes(3)

    const kinds = Array.from({ length: 16 }, (_, i) => String(i))
    expect(await store.liveKeys([...kinds, 'a'])).toEqual(['a:1'])
    expect(await store.liveKeys([...kinds, 'b'])).toEqual(['b:2'])
    expect(await store.liveKeys(['a'])).toEqual(['a:1'])
    expect(prepare).toHaveBeenCalledTimes(5)
    expect(store.takeMetrics()).toMatchObject({ operations: 10, failures: 0 })
  } finally {
    await store.close()
  }
})

test('batch reservations rebind the owner and count a rejected reservation as successful SQL', async () => {
  const store = new Store(':memory:')
  try {
    const batch = { expires: Math.floor(Date.now() / 1000) + 60 }
    for (let i = 0; i < 8; i++) {
      expect(await reserveBatch(store, `batch:a:${i}`, 'batch:a:', batch)).toBe(true)
    }
    expect(await reserveBatch(store, 'batch:a:8', 'batch:a:', batch)).toBe(false)
    expect(await reserveBatch(store, 'batch:b:0', 'batch:b:', batch)).toBe(true)
    expect(store.takeMetrics()).toMatchObject({ operations: 10, failures: 0 })
  } finally {
    await store.close()
  }
})

test('SQL metrics count transaction control and failures once per interval', async () => {
  const store = new Store(':memory:')
  try {
    await store.transaction(async () => {
      await store.set('key', 1)
      await store.set('key', 2)
    })
    const committed = store.takeMetrics()
    expect(committed).toMatchObject({ operations: 4, failures: 0 })
    expect(committed.max_ms).toBeGreaterThan(0)
    expect(committed.total_ms).toBeGreaterThanOrEqual(committed.max_ms)

    await expect(
      store.transaction(async () => {
        await store.del('key')
        throw new Error('cancel')
      }),
    ).rejects.toThrow('cancel')
    expect(store.takeMetrics()).toMatchObject({ operations: 3, failures: 0 })

    store.db.exec(
      "CREATE TRIGGER reject_delete BEFORE DELETE ON kv BEGIN SELECT RAISE(ABORT, 'blocked'); END",
    )
    await expect(
      store.transaction(async () => {
        await store.del('key')
      }),
    ).rejects.toThrow('blocked')
    expect(store.takeMetrics()).toMatchObject({ operations: 3, failures: 1 })
    expect(store.takeMetrics()).toEqual({ operations: 0, failures: 0, total_ms: 0, max_ms: 0 })
    expect(await store.get('key')).toBe(2)
  } finally {
    await store.close()
  }
})
