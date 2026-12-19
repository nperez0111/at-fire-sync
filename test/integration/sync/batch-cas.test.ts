import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { Store } from '../../../src/core/store.ts'
import { now } from '../../../src/core/time.ts'
import { prepareBatch } from '../../../src/sync/batch.ts'
import { base, batchRaces, planBatch } from '../../support/batch-races.ts'

test('SQLite fences stale appends, publication and cleanup', async () => {
  const db = new Store(':memory:')
  try {
    await batchRaces(db, db)
  } finally {
    await db.close()
  }
})

test('SQLite rejects changes to the owner, expiry or base even with the same version', async () => {
  const db = new Store(':memory:')
  try {
    vi.setSystemTime(1700000000000)
    const user = { did: 'did:plc:test', kid: 'key' }
    const start = await planBatch(db, user, 'true', 'first')
    const token = (await prepareBatch(db, base, start)).accepted!.batch
    const plan = await planBatch(db, user, token, 'second')
    const key = start.batchKey!
    for (const change of [{ owner: 'other' }, { expires: 1 }, { revision: 'other' }, {}]) {
      const value = { ...plan.pending, ...change }
      const ttl = Object.keys(change).length ? plan.pending!.expires - now() : 60
      await db.set(key, value, ttl)
      await assert.rejects(prepareBatch(db, base, plan), { status: 412 })
      assert.deepEqual(await db.get(key), value)
    }
    await db.set(key, plan.pending, 7200)
    vi.setSystemTime(plan.pending!.expires * 1000)
    await assert.rejects(prepareBatch(db, base, plan), { status: 400 })
    assert.equal(await db.get(key), undefined)
  } finally {
    vi.useRealTimers()
    await db.close()
  }
})
