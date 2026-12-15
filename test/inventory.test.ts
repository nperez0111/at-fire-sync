import { expect, test } from 'vitest'
import { inventory } from '../scripts/inventory.ts'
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
  await db.set(keys.link(id), { did: id, origin, generation, kid: 'sample' })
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
        return id === account ? result : 'empty'
      })
    await expect(run('ready', 'current', account)).rejects.toThrow()
    expect(await run('check', 'ready')).toBe(true)
    expect(await run('ready', 'ready')).toBe(false)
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
