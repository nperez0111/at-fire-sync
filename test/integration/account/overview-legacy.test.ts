import assert from 'node:assert/strict'
import { test } from 'vitest'
import { overviewSummary } from '../../../src/space/overview.ts'
import { collection, ref } from '../../../src/space/personal.ts'
import type { Call } from '../../../src/space/remote.ts'
import { space } from '../../support/space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'

async function converted() {
  const remote = space(did, kid)
  await remote.seed({
    modified: 123,
    collections: {
      ':bookmarks': {
        modified: 123,
        items: { ':a': { id: 'a', payload: 'opaque', modified: 123 } },
      },
    },
  })
  const { head, records } = remote
  const guard = `guard-${head.slice(5)}-${records.get(head).prefix}`
  records.get(head).version = 4100
  records.get(guard).version = 4100
  for (let version = 2; version <= 4100; version++)
    records.set(`${head}-${version}`, { $type: collection, version })
  for (let i = 0; i < 1100; i++) records.set(`chunk-${head.slice(5)}-${i}`, {})
  const uri = (key: string) => `${ref(did)}/${did}/${collection}/${key}`
  let pages = 0
  const read: Call = async (op, args) => {
    if (op !== 'listRecords') return remote.call(op, args)
    pages++
    assert.equal(args.excludeValues, true)
    const names = ['generation', ...records.keys()]
      .sort()
      .reverse()
      .filter((key) => !args.cursor || uri(key) < String(args.cursor))
      .slice(0, Number(args.limit))
    return {
      records: names.map((rkey) => ({ collection, rkey, cid: 'fixture' })),
      cursor: names.length === args.limit ? uri(names.at(-1)!) : undefined,
    }
  }
  return { read, head, guard, records, pages: () => pages }
}

test('converted Space totals stay bounded across thousands of numbered guards', async () => {
  for (const passkeys of [0, 40]) {
    const { read, records, pages } = await converted()
    for (let i = 0; i < passkeys; i++) records.set(`passkey-${i}`, {})
    assert.deepEqual(await overviewSummary(read, did), {
      bytes: 6,
      collections: { bookmarks: { count: 1, bytes: 6, modified: 123 } },
    })
    assert.ok(pages() <= (passkeys ? 3 : 2))
  }
})

test('a numbered guard range cannot hide a different owner or reset', async () => {
  const { read, records, head } = await converted()
  for (const key of [
    `head-${'-'.repeat(43)}`,
    `head-${'z'.repeat(43)}-23`,
    `guard-${'-'.repeat(43)}-${'a'.repeat(64)}`,
    `reset-${head.slice(5)}-${'b'.repeat(64)}`,
  ]) {
    records.set(key, {})
    await assert.rejects(overviewSummary(read, did))
    records.delete(key)
  }
})

test('discovery still verifies the exact head, sentinel and rotating guard after seeking', async () => {
  const { read, head, guard, records } = await converted()
  for (const key of [head, `${head}-1`, guard]) {
    const missing: Call = (op, args) => (args.rkey === key ? Promise.resolve(null) : read(op, args))
    await assert.rejects(overviewSummary(missing, did))
    const original = records.get(key)
    records.delete(key)
    await assert.rejects(overviewSummary(read, did))
    records.set(key, original)
  }
})

test('opaque or disordered listings cannot authorize a numbered guard seek', async () => {
  for (const mode of ['opaque', 'unordered', 'changed', 'changed-cursor']) {
    const { read, pages } = await converted()
    let expected: string | undefined
    let unexpected = false
    const provider: Call = async (op, args) => {
      if (op !== 'listRecords') return read(op, args)
      if (!mode.startsWith('changed') && args.cursor !== expected) unexpected = true
      const page = await read(op, {
        ...args,
        cursor: mode === 'opaque' ? expected?.slice(1) : args.cursor,
      })
      if (mode === 'unordered' && !args.cursor)
        page.records.splice(0, 2, page.records[1], page.records[0])
      if (mode === 'opaque' && page.cursor) page.cursor = `!${page.cursor}`
      if (mode === 'changed' && args.cursor) page.records.reverse()
      if (mode === 'changed-cursor' && args.cursor) page.cursor = 'opaque'
      expected = page.cursor
      return page
    }
    await assert.rejects(overviewSummary(provider, did))
    assert.equal(unexpected, false)
    assert.ok(pages() <= 4)
  }
})
