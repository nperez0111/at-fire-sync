import { expect, test, vi } from 'vitest'
import { Store } from '../src/core/store.ts'

test('each store disables trusted schema and reuses statements across rollback', () => {
  const store = new Store(':memory:')
  const other = new Store(':memory:')
  try {
    for (const { db } of [store, other]) {
      expect(db.prepare('PRAGMA trusted_schema').get()?.trusted_schema).toBe(0)
    }
    const prepare = vi.spyOn(store.db, 'prepare')
    store.set('a', 1)
    expect(store.get('a')).toBe(1)
    expect(() =>
      store.transaction(() => {
        store.set('a', 2)
        expect(store.get('a')).toBe(2)
        throw new Error('abort')
      }),
    ).toThrow('abort')
    store.set('b', 3)
    expect(store.get('a')).toBe(1)
    expect(store.get('b')).toBe(3)
    expect(other.get('a')).toBeUndefined()
    expect(prepare).toHaveBeenCalledTimes(2)
  } finally {
    store.db.close()
    other.db.close()
  }
})

test('liveKeys rebinds kinds by arity without retaining large statements', () => {
  const store = new Store(':memory:')
  try {
    store.set('a:1', true)
    store.set('b:2', true)
    store.set('b:expired', true, -1)
    const prepare = vi.spyOn(store.db, 'prepare')
    expect(store.liveKeys([])).toEqual([])
    expect(store.liveKeys(['a'])).toEqual(['a:1'])
    expect(store.liveKeys(['b'])).toEqual(['b:2'])
    expect(store.liveKeys(['a', 'b']).sort()).toEqual(['a:1', 'b:2'])
    expect(prepare).toHaveBeenCalledTimes(3)

    const kinds = Array.from({ length: 16 }, (_, i) => String(i))
    expect(store.liveKeys([...kinds, 'a'])).toEqual(['a:1'])
    expect(store.liveKeys([...kinds, 'b'])).toEqual(['b:2'])
    expect(store.liveKeys(['a'])).toEqual(['a:1'])
    expect(prepare).toHaveBeenCalledTimes(5)
    expect(store.takeMetrics()).toMatchObject({ operations: 10, failures: 0 })
  } finally {
    store.db.close()
  }
})

test('batch reservations rebind the owner and count a rejected reservation as successful SQL', () => {
  const store = new Store(':memory:')
  try {
    const batch = { expires: Math.floor(Date.now() / 1000) + 60 }
    for (let i = 0; i < 8; i++) {
      expect(store.reserveBatch(`batch:a:${i}`, 'batch:a:', batch)).toBe(true)
    }
    expect(store.reserveBatch('batch:a:8', 'batch:a:', batch)).toBe(false)
    expect(store.reserveBatch('batch:b:0', 'batch:b:', batch)).toBe(true)
    expect(store.takeMetrics()).toMatchObject({ operations: 10, failures: 0 })
  } finally {
    store.db.close()
  }
})

test('SQL metrics count transaction control and failures once per interval', () => {
  const store = new Store(':memory:')
  try {
    store.transaction(() => {
      store.set('key', 1)
      store.set('key', 2)
    })
    const committed = store.takeMetrics()
    expect(committed).toMatchObject({ operations: 4, failures: 0 })
    expect(committed.max_ms).toBeGreaterThan(0)
    expect(committed.total_ms).toBeGreaterThanOrEqual(committed.max_ms)

    expect(() =>
      store.transaction(() => {
        store.del('key')
        throw new Error('cancel')
      }),
    ).toThrow('cancel')
    expect(store.takeMetrics()).toMatchObject({ operations: 3, failures: 0 })

    store.db.exec(
      "CREATE TRIGGER reject_delete BEFORE DELETE ON kv BEGIN SELECT RAISE(ABORT, 'blocked'); END",
    )
    expect(() =>
      store.transaction(() => {
        store.del('key')
      }),
    ).toThrow('blocked')
    expect(store.takeMetrics()).toMatchObject({ operations: 3, failures: 1 })
    expect(store.takeMetrics()).toEqual({ operations: 0, failures: 0, total_ms: 0, max_ms: 0 })
    expect(store.get('key')).toBe(2)
  } finally {
    store.db.close()
  }
})
