import { expect, test } from 'vitest'
import { batchesClear, inventory, MissingScope } from '../scripts/inventory.ts'
import { ProviderFailure } from '../src/space/remote.ts'
import { Failure } from '../src/core/validation.ts'
import { hash } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { Store } from '../src/core/store.ts'

const origin = 'https://sync.example.org'
const did = 'did:example:alice'
const other = 'did:example:bob'
const generation = hash('generation')
const account = hash(did).slice(0, 16)
const journal = 'convert3:' + hash(JSON.stringify([did, generation]))

async function linked(db: Store, id = did) {
  await db.set(keys.link(id), {
    did: id,
    origin,
    generation,
    kid: '1234567890123-abcdefghijklmnopqrstuv',
  })
  await db.set(keys.at(id), { fixture: true })
}

test('pending resets block both linked and unlinked accounts while healthy accounts still run', async () => {
  const db = new Store(':memory:')
  try {
    await linked(db)
    await db.set(keys.resetPending(other), true)
    const visited: string[] = []
    const run = () =>
      inventory(db, origin, 'check', undefined, async (link) => {
        visited.push(link.did)
        return 'current'
      })
    expect(await run()).toBe(false)
    await linked(db, other)
    expect(await run()).toBe(false)
    expect(visited).toEqual([did, did])
    await db.del(keys.resetPending(other))
    expect(await run()).toBe(true)
  } finally {
    await db.close()
  }
})

test('journal reconciliation includes unselected links and rejects missing or replaced generations', async () => {
  const db = new Store(':memory:')
  try {
    await linked(db, other)
    await db.set(journal, { verified: true }, 'permanent')
    const run = () =>
      inventory(db, origin, 'check', hash(other).slice(0, 16), async () => 'current')
    expect(await run()).toBe(false)
    await linked(db)
    expect(await run()).toBe(true)
    await db.set(keys.link(did), { did, origin, generation: hash('replacement') })
    expect(await run()).toBe(false)
    expect(await db.get(journal)).toEqual({ verified: true })
  } finally {
    await db.close()
  }
})

test('check flags interrupted work; ready checks every Space and requires cleanup', async () => {
  const db = new Store(':memory:')
  try {
    await linked(db)
    await linked(db, other)
    const operations: string[] = []
    const run = (mode: 'check' | 'ready', result: string, only?: string) =>
      inventory(db, origin, mode, only, async (link, id, operation) => {
        operations.push(operation)
        return id === account ? result : 'current'
      })
    await expect(run('ready', 'current', account)).rejects.toThrow()
    expect(await run('check', 'ready')).toBe(true)
    expect(await run('ready', 'ready')).toBe(false)
    expect(await run('ready', 'empty')).toBe(false)
    await db.set(journal, { verified: false }, 'permanent')
    expect(await run('check', 'pending')).toBe(false)
    expect(await run('check', 'pending-verification')).toBe(false)
    await db.set(journal, { verified: true }, 'permanent')
    expect(await run('check', 'verified')).toBe(true)
    expect(await run('ready', 'verified')).toBe(false)
    expect(await run('ready', 'current')).toBe(false)
    await db.del(journal)
    expect(await run('ready', 'current')).toBe(true)
    expect(new Set(operations)).toEqual(new Set(['check']))
  } finally {
    await db.close()
  }
})

test('reviewed missing grants are skipped for controls and readiness; fresh OAuth requires re-evaluation', async () => {
  const db = new Store(':memory:')
  try {
    await linked(db)
    await linked(db, other)
    await db.del(keys.at(did))
    const visited: string[] = []
    const run = (
      mode: 'check' | 'apply' | 'cleanup' | 'rollback' | 'ready',
      ids: string[],
      only?: string,
    ) =>
      inventory(
        db,
        origin,
        mode,
        only,
        async (link, _, operation) => {
          visited.push(link.did)
          return operation === 'rollback' ? 'unchanged' : 'current'
        },
        ids,
        async () => true,
      )
    expect(await run('apply', [])).toBe(false)
    expect(await run('apply', [hash('unknown').slice(0, 16)])).toBe(false)
    await expect(run('apply', [account, account])).rejects.toThrow()
    await expect(run('apply', ['*'])).rejects.toThrow()
    await expect(run('apply', [account], account)).rejects.toThrow()
    expect(visited).toEqual([])
    for (const mode of ['check', 'apply', 'rollback', 'cleanup', 'ready'] as const)
      expect(await run(mode, [account])).toBe(true)
    expect(visited).toEqual(Array(5).fill(other))
    await linked(db)
    expect(await run('apply', [account])).toBe(false)
    await db.del(keys.at(other))
    for (const mode of ['check', 'apply', 'cleanup'] as const)
      expect(await run(mode, [], account)).toBe(true)
    expect(visited).toEqual([...Array(5).fill(other), did, did, did])
    expect(await run('ready', [])).toBe(false)
    expect(await run('ready', [hash(other).slice(0, 16)])).toBe(true)
  } finally {
    await db.close()
  }
})

test('only confirmed missing scope qualifies; ambiguous denials and other errors block', async () => {
  const db = new Store(':memory:')
  try {
    await linked(db)
    let visits = 0
    const run = (error: Error) =>
      inventory(
        db,
        origin,
        'ready',
        undefined,
        async () => {
          visits++
          return 'current'
        },
        [account],
        async () => {
          throw error
        },
      )
    expect(await run(new MissingScope())).toBe(true)
    for (const error of [
      new ProviderFailure('authorization'),
      new ProviderFailure('quota'),
      new ProviderFailure('unavailable'),
      new Failure(401),
      new Failure(403),
      new Error('invalid_grant'),
    ])
      expect(await run(error)).toBe(false)
    expect(visits).toBe(0)
    expect(await inventory(db, origin, 'check', undefined, async () => 'unexpected')).toBe(false)
  } finally {
    await db.close()
  }
})

test('journals, resets and live batches prevent deferral and gate writes without deleting rows', async () => {
  const db = new Store(':memory:')
  try {
    await linked(db)
    await linked(db, other)
    await db.del(keys.at(did))
    let visits = 0
    const run = (mode: 'apply' | 'rollback' | 'cleanup' | 'ready', only?: string) =>
      inventory(
        db,
        origin,
        mode,
        only,
        async () => {
          visits++
          return 'current'
        },
        only ? [] : [account],
      )
    for (const key of [journal, 'convert3:recover:' + hash(did), keys.resetPending(did)]) {
      await db.set(key, true, 'permanent')
      expect(await run('apply')).toBe(false)
      expect(await db.get(key)).toBe(true)
      await db.del(key)
    }
    const batch = keys.batch('unknown', 'fixture')
    await db.set(batch, true, 600)
    expect(await batchesClear(db)).toBe(false)
    for (const mode of ['apply', 'cleanup', 'rollback', 'ready'] as const)
      expect(await run(mode)).toBe(false)
    expect(await run('apply', hash(other).slice(0, 16))).toBe(false)
    expect(visits).toBe(0)
    expect(await db.get(batch)).toBe(true)
    await db.set(batch, true, -1)
    expect(await run('ready')).toBe(true)
    expect(await db.keys('batch:', 'batch;')).toEqual([batch])
  } finally {
    await db.close()
  }
})
