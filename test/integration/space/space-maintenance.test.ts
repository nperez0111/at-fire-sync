import { expect, test } from 'vitest'
import { maintenanceLink } from '../../../scripts/maintain-space.ts'
import { hash, random } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { maintainSpace } from '../../../src/space/maintenance.ts'
import { collection } from '../../../src/space/personal.ts'
import type { Call } from '../../../src/space/remote.ts'
import { marker } from '../../support/generation.ts'
import { space } from '../../support/space.ts'

async function fixture() {
  const kid = random()
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const client = space(did, kid)
  const { records } = client
  await client.seed({
    modified: 8,
    collections: {
      ':tabs': {
        modified: 4,
        items: {
          ':old': { id: 'old', modified: 1, expires: 2, payload: 'expired' },
          ':new': { id: 'new', modified: 4, payload: 'live' },
        },
      },
    },
  })
  const generation = marker(did, kid).value
  records.set('generation', generation)
  const orphan = `chunk-${hash(kid)}-${hash('orphan')}-${'a'.repeat(22)}`
  records.set(orphan, { content: 'unused' })
  const call: Call = async (op, args) =>
    op === 'listRecords'
      ? { records: [...records.keys()].map((rkey) => ({ rkey, collection, cid: hash(rkey) })) }
      : client.call(op, args)
  const link = { did, kid, generation: generation.digest }
  return { ...client, call, link, orphan }
}

test('maintenance refuses outstanding linked and recovery conversion journals for this account', async () => {
  const db = new Store(':memory:')
  const { link } = await fixture()
  const { did, generation } = link
  const origin = 'https://sync.example'
  try {
    await db.set(keys.link(did), { ...link, origin })
    await db.set('convert3:recover:' + hash('did:plc:other'), {})
    for (const key of [
      'convert3:' + hash(JSON.stringify([did, generation])),
      'convert3:recover:' + hash(did),
    ]) {
      await db.set(key, { phase: 'cleanup' }, 'permanent')
      await expect(maintenanceLink(db, did, origin)).rejects.toThrow('409')
      await db.del(key)
    }
    expect(await maintenanceLink(db, did, origin)).toMatchObject(link)
  } finally {
    await db.close()
  }
})

test('maintenance verifies cold, drops only owned garbage, and preserves Sync clocks', async () => {
  const { call, link, orphan, records, verify, stats } = await fixture()
  const foreign = orphan.replace(hash(link.kid), hash('other'))
  records.set(foreign, {})
  expect(await maintainSpace(call, link)).toMatchObject({ orphans: 1, expired: 1 })
  expect(stats.writes).toBe(0)
  expect(await maintainSpace(call, link, true)).toMatchObject({
    published: true,
    incomplete: false,
  })
  expect(records.has(orphan)).toBe(false)
  expect(records.has(foreign)).toBe(true)
  expect((await verify()).state).toEqual({
    modified: 8,
    collections: {
      ':tabs': { modified: 4, items: { ':new': { id: 'new', modified: 4, payload: 'live' } } },
    },
  })
  expect(await maintainSpace(call, link, true)).toEqual({
    orphans: 0,
    expired: 0,
    published: false,
    incomplete: false,
  })
})

test('a concurrent publication fences a stale sweep before any delete', async () => {
  const { call, link, records, orphan, load } = await fixture()
  const other = await load({ collection: 'tabs', ids: ['new'], time: 0 })
  const race: Call = async (op, args) => {
    if (op === 'applyWrites') await other.commit(9, new Map([['new', null]]))
    return call(op, args)
  }
  await expect(maintainSpace(race, link, true)).rejects.toThrow()
  expect(records.has(orphan)).toBe(true)
})

test('missing reachable data blocks all maintenance writes', async () => {
  const { call, link, records, stats, orphan } = await fixture()
  for (const key of records.keys())
    if (key.startsWith('chunk-') && key !== orphan) records.delete(key)
  await expect(maintainSpace(call, link, true)).rejects.toThrow()
  expect(stats.writes).toBe(0)
})

test('a later sweep recovers leftover batches after a confirmed publication', async () => {
  const { call, link, records, orphan } = await fixture()
  for (let i = 0; i < 430; i++)
    records.set(orphan.replace(hash('orphan'), hash(String(i))), { content: 'unused' })
  let published = false
  const interrupt: Call = async (op, args) => {
    if (op === 'applyWrites') {
      if (published) throw new Error('offline')
      published = true
    }
    return call(op, args)
  }
  expect(await maintainSpace(interrupt, link, true)).toMatchObject({
    published: true,
    incomplete: true,
  })
  const retry = await maintainSpace(call, link, true)
  expect(retry.orphans).toBeGreaterThan(200)
  expect(retry).toMatchObject({ expired: 0, published: true, incomplete: false })
  expect(await maintainSpace(call, link)).toMatchObject({ orphans: 0, expired: 0 })
})

test('deep offsets skip cold payloads only when all rows are live', async () => {
  const client = space('did:plc:abcdefghijklmnopqrstuvwx', random())
  const items = Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => [
      ':' + i,
      { id: String(i), modified: i, payload: 'x'.repeat(18000), expires: i % 2 ? 10 : 100 },
    ]),
  )
  await client.seed({ modified: 60, collections: { ':tabs': { modified: 60, items } } })
  async function first(time: number, offset: number, reverse: boolean) {
    const store = await client.load({ collection: 'tabs', stream: true, time })
    for await (const row of store.scan({ offset, reverse, limit: 1, newer: 2, older: 59 }))
      return row.id
  }
  expect(await first(0, 50, true)).toBe('8')
  expect(client.stats.chunks).toBeLessThan(6)
  expect(await first(10, 20, false)).toBe('44')
})
