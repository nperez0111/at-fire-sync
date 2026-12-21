import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  IndexedCollection,
  validateDescriptor,
  type Descriptor,
} from '../../../src/space/indexed.ts'
import { chunkBytes } from '../../../src/space/chunks.ts'
import type { Item } from '../../../src/space/snapshot.ts'

async function collect<T>(stream: AsyncIterable<T>) {
  const rows: T[] = []
  for await (const row of stream) rows.push(row)
  return rows
}

function fixture(onRead?: () => Promise<void>) {
  const chunks = new Map<string, Buffer>()
  const cost = { read: 0, retired: 0 }
  let serial = 0
  const io = {
    async get(ref: string) {
      if (onRead) await onRead()
      const raw = chunks.get(ref)
      assert.ok(raw)
      cost.read += raw.length
      return raw
    },
    put(raw: Buffer) {
      assert.ok(raw.length > 0 && raw.length <= chunkBytes)
      const ref = 'x'.repeat(43) + '-' + String(++serial).padStart(22, '0')
      chunks.set(ref, raw)
      return ref
    },
    retire(ref: string) {
      cost.retired += chunks.get(ref)!.length
      assert.ok(chunks.delete(ref))
    },
  }
  let descriptor: Descriptor | undefined
  const open = (time = -1) => new IndexedCollection(io, descriptor, time)
  async function edit(rows: (Item | string)[], modified: number, time = -1) {
    cost.read = cost.retired = 0
    const changes = new Map<string, Item | null>()
    for (const row of rows)
      if (typeof row === 'string') changes.set(row, null)
      else changes.set(row.id, row)
    descriptor = JSON.parse(JSON.stringify(await open(time).edit(changes, modified))) as Descriptor
    validateDescriptor('history', descriptor)
    return descriptor
  }
  async function inventory() {
    const refs = await collect(open().refs())
    assert.equal(refs.length, chunks.size)
    assert.deepEqual(new Set(refs), new Set(chunks.keys()))
  }
  return { edit, open, inventory, cost }
}

test('a short scan avoids eager downloads and stopping a full scan drains pending reads', async () => {
  let active = 0,
    peak = 0
  const { open, edit, cost } = fixture(async () => {
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setImmediate(resolve))
    active--
  })
  await edit(
    Array.from({ length: 101 }, (_, modified) => ({
      id: String(modified),
      modified,
      payload: 'x'.repeat(4600),
    })),
    100,
  )
  let count = 0
  for await (const row of open().scan({ reverse: true, limit: 11 })) {
    assert.equal(row.modified, 100 - count)
    if (++count === 11) break
  }
  assert.equal(count, 11)
  assert.ok(cost.read < 128 * 1024)
  peak = 0
  for await (const row of open().scan()) {
    assert.equal(row.modified, 0)
    break
  }
  assert.ok(peak > 1)
  assert.equal(active, 0)
})

test('distant edits preserve their neighbors without fetching or replacing most of the collection', async () => {
  const { edit, open, inventory, cost } = fixture()
  const rows = Array.from({ length: 3001 }, (_, i) => ({
    id: `row${i}`,
    modified: i,
    payload: 'x'.repeat(4600),
  }))
  await edit(rows, 3000)
  const ttl = { ...rows[21], expires: 9000 }
  await edit([ttl], 3001)
  const moved = { ...rows[20], modified: 3002 }
  await edit([moved, 'row22', 'row2101'], 3002)
  assert.ok(cost.read < 1024 * 1024)
  assert.ok(cost.retired < 1024 * 1024)
  assert.deepEqual(await collect(open().scan({ newer: 3000 })), [moved])
  assert.deepEqual(await open().getMany(['row22', 'row2101', 'row21']), new Map([[ttl.id, ttl]]))
  await inventory()
})

test('multipart records with equal timestamps survive a delete and a replacement', async () => {
  const { edit, open, inventory } = fixture()
  const payload = 'é'.repeat(131072)
  const rows = Array.from({ length: 4 }, (_, i) => ({
    id: String(i),
    payload,
    modified: i === 0 ? 0 : 1,
  }))
  await edit(rows, 1)
  assert.deepEqual(await collect(open().scan({ newer: 0, older: 1 })), [])
  assert.deepEqual(await collect(open().scan({ older: 1, reverse: true })), [rows[0]])
  assert.deepEqual(await collect(open().scan({ newer: 0, reverse: true })), [
    rows[3],
    rows[2],
    rows[1],
  ])
  const updated = { ...rows[3], payload: 'small' }
  await edit(['2', updated], 2)
  assert.deepEqual(await collect(open().scan()), [rows[0], rows[1], updated])
  await inventory()
})

test('a wave of expirations keeps live totals accurate and cleanup bounded', async () => {
  const { edit, open, inventory, cost } = fixture()
  const rows = Array.from({ length: 12000 }, (_, i) => ({
    id: String(i),
    modified: 1,
    expires: i + 0.5,
    payload: '旧',
  }))
  await edit(rows, 1)
  assert.deepEqual(await open(9000.5).stats(), { count: 2999, bytes: 8997 })
  assert.ok(cost.read < 64 * 1024)
  await edit([{ id: 'a', modified: 2, payload: '' }], 2, 9000.5)
  assert.ok(cost.retired < 256 * 1024)
  assert.deepEqual(await open(9000.5).stats(), { count: 3000, bytes: 8997 })
  await inventory()
})

test('random batches match live model for point reads, strict ranges, expiry and ordering', async () => {
  const { edit, open, inventory } = fixture()
  const model = new Map<string, Item>()
  let seed = 113
  const random = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % n
  }
  for (let time = 1; time <= 60; time++) {
    const batch: (string | Item)[] = []
    for (let i = 0; i < 13; i++) {
      const id = ['__proto__', 'constructor', ':', '~~~'][random(101)] ?? String(random(300))
      const prior = model.get(id)
      if (random(7) === 0) {
        model.delete(id)
        batch.push(id)
        continue
      }
      const row =
        prior && random(3) === 0
          ? { ...prior }
          : {
              id,
              payload: '雪'.repeat(random(600)),
              modified: random(time + 1),
            }
      if (random(3)) row.expires = time + random(11)
      else delete row.expires
      batch.push(row)
      model.set(id, row)
    }
    await edit(batch, time, time)
    const view = open(time)
    const live = [...model.values()].filter(
      (row) => row.expires === undefined || row.expires > time,
    )
    live.sort((a, b) => a.modified - b.modified || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    assert.deepEqual(await view.stats(), {
      count: live.length,
      bytes: live.reduce((n, row) => n + Buffer.byteLength(row.payload), 0),
    })
    assert.deepEqual(await collect(view.scan()), live)
    const newer = random(time),
      older = newer + random(time) + 1
    assert.deepEqual(
      await collect(view.scan({ newer, older, reverse: true })),
      live.filter((row) => row.modified > newer && row.modified < older).reverse(),
    )
    const ids = batch.map((row) => (typeof row === 'string' ? row : row.id))
    assert.deepEqual(
      await view.getMany(ids),
      new Map(live.filter((row) => ids.includes(row.id)).map((row) => [row.id, row])),
    )
    await inventory()
  }
})
