import assert from 'node:assert/strict'
import type { Store } from '../../src/core/store.ts'
import type { Context } from '../../src/http/context.ts'
import { prepareBatch, upload } from '../../src/sync/batch.ts'
import type { Space } from '../../src/sync/execute.ts'

export const base = { revision: '0::', state: { modified: 0 } } as Space

export function planBatch(
  db: Store,
  user: { did: string; kid: string },
  token: string,
  id: string,
  commit = false,
) {
  const url = new URL(`https://storage.example.org/?batch=${token}`)
  if (commit) url.searchParams.set('commit', 'true')
  const body = JSON.stringify([{ id, payload: id }])
  return upload({ db, url, body, req: { headers: {} } } as Context, user, 'tabs', '')
}

// Use two plans from the same optimistic read, independent of lock-loss
// notification timing. Run against both SQL dialects.
export async function batchRaces(db: Store, peer: Store) {
  const user = { did: 'did:plc:race', kid: 'key' }
  const start = await planBatch(db, user, 'true', 'first')
  const token = (await prepareBatch(db, base, start)).accepted!.batch
  const key = start.batchKey!
  const append = await planBatch(db, user, token, 'append')
  const stale = await planBatch(peer, user, token, 'stale', true)
  const other = await planBatch(peer, user, token, 'other')
  const results = await Promise.allSettled([
    prepareBatch(db, base, append),
    prepareBatch(peer, base, other),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const winner = results[0].status === 'fulfilled' ? 'append' : 'other'
  await assert.rejects(prepareBatch(peer, base, stale), { status: 412 })
  const seal = () => planBatch(db, user, token, 'final', true)
  const before = await planBatch(peer, user, token, 'late')
  const first = await prepareBatch(db, base, await seal())
  assert.deepEqual(Object.keys(first.updates!), [':first', ':' + winner, ':final'])
  await assert.rejects(prepareBatch(peer, base, before), { status: 412 })
  for (const commit of [false, true]) {
    const changed = await planBatch(peer, user, token, 'changed', commit)
    await assert.rejects(prepareBatch(peer, base, changed), { status: 412 })
  }
  await assert.rejects(prepareBatch(db, { ...base, revision: 'other' }, await seal()), {
    status: 412,
  })
  const retry = await prepareBatch(db, base, await seal())
  assert.deepEqual(retry.updates, first.updates)
  await first.cleanup!()
  const pending = await peer.get(key)
  assert.equal(pending.records, 3)
  assert.equal(pending.expires, append.pending!.expires)
  await retry.cleanup!()
  assert.equal(await db.get(key), undefined)
  await assert.rejects(prepareBatch(peer, base, before), { status: 412 })
  assert.equal(await db.get(key), undefined)
}
