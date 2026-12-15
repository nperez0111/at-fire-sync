import assert from 'node:assert/strict'
import { test } from 'vitest'
import { IndexedCollection, validateDescriptor, type Descriptor } from '../src/space/indexed.ts'
import { chunkBytes } from '../src/space/chunks.ts'
import { compare, key } from '../src/space/pages.ts'
import type { Item } from '../src/space/snapshot.ts'

async function collect<T>(stream: AsyncIterable<T>) {
  const rows: T[] = []
  for await (const row of stream) rows.push(row)
  return rows
}

function fixture(onRead?: (ref: string) => Promise<void>) {
  const chunks = new Map<string, Buffer>()
  const payloads = new Set<string>()
  const reads: string[] = []
  const retired: string[] = []
  let serial = 0
  const io = {
    async get(ref: string) {
      reads.push(ref)
      if (onRead) await onRead(ref)
      const raw = chunks.get(ref)
      assert.ok(raw)
      return raw
    },
    put(raw: Buffer) {
      assert.ok(raw.length > 0 && raw.length <= chunkBytes)
      const ref = 'x'.repeat(43) + '-' + String(++serial).padStart(22, '0')
      chunks.set(ref, raw)
      if (raw[1] === 123) payloads.add(ref) // [{ starts a payload, [height starts a node
      return ref
    },
    retire(ref: string) {
      assert.ok(chunks.delete(ref))
      retired.push(ref)
    },
  }
  let descriptor: Descriptor | undefined
  const open = (time = -1) => new IndexedCollection(io, descriptor, time)
  async function edit(rows: (Item | string)[], modified: number, time = -1) {
    reads.length = retired.length = 0
    const changes = new Map<string, Item | null>()
    for (const row of rows)
      if (typeof row === 'string') changes.set(row, null)
      else changes.set(row.id, row)
    descriptor = JSON.parse(JSON.stringify(await open(time).edit(changes, modified))) as Descriptor
    validateDescriptor('history', descriptor)
    assert.ok(JSON.stringify(descriptor).length < 10000)
    return descriptor
  }
  async function inventory() {
    const refs = await collect(open().refs())
    assert.equal(refs.length, chunks.size)
    assert.deepEqual(new Set(refs), new Set(chunks.keys()))
  }
  async function retireAll() {
    for await (const ref of open().refs()) io.retire(ref)
    assert.equal(chunks.size, 0)
  }
  return { edit, open, inventory, retireAll, reads, retired, payloads }
}

test('point paths and full scans overlap six cold reads; selective scans start with one page', async () => {
  const active = { index: 0, page: 0 }
  const peak = { ...active }
  const { open, edit, reads, payloads } = fixture(async (ref) => {
    const kind = payloads.has(ref) ? 'page' : 'index'
    peak[kind] = Math.max(peak[kind], ++active[kind])
    await new Promise((resolve) => setImmediate(resolve))
    active[kind]--
  })
  const rows = Array.from({ length: 240 }, (_, modified) => ({
    id: 'key-' + modified,
    payload: 'x'.repeat(4300),
    modified,
  }))
  await edit(rows, 239)
  const wanted = rows.filter((_, i) => i % 12 === 0)
  assert.deepEqual(
    await open().getMany(wanted.map((row) => row.id)),
    new Map(wanted.map((row) => [row.id, row])),
  )
  assert.deepEqual(peak, { index: 6, page: 6 })
  peak.page = 0
  assert.deepEqual(await collect(open().scan({ reverse: true })), rows.slice().reverse())
  assert.equal(peak.page, 6)
  for (const options of [{ limit: 1 }, { newer: 237 }]) {
    reads.length = 0
    for await (const row of open().scan({ ...options, reverse: true })) {
      assert.deepEqual(row, rows.at(-1))
      break
    }
    assert.equal(reads.filter((r) => payloads.has(r)).length, 1)
  }
})

test('a one-row tail does not inflate read-ahead and early returns drain pending reads', async () => {
  let active = 0
  const { open, edit, reads, payloads } = fixture(async () => {
    active++
    await new Promise((resolve) => setImmediate(resolve))
    active--
  })
  // Ten records per full page and one in the tail.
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
  assert.equal(reads.filter((r) => payloads.has(r)).length, 2)
  assert.equal(active, 0)
  reads.length = 0
  for await (const row of open().scan()) {
    assert.equal(row.modified, 0)
    break
  }
  assert.equal(reads.filter((r) => payloads.has(r)).length, 6)
  assert.equal(active, 0)
})

test('sparse point edits rewrite only affected runs and a fitting tail, not the intervening pages', async () => {
  const { edit, open, inventory, retireAll, reads, retired, payloads } = fixture()
  const rows = Array.from({ length: 3001 }, (_, i) => ({
    id: `row${i}`,
    modified: i,
    payload: 'x'.repeat(4600),
  }))
  const before = await edit(rows, 3000)
  assert.ok('ref' in before.pages && 'ref' in before.ids)
  assert.equal((await open().getMany(['missing'])).size, 0)
  assert.equal(reads.filter((r) => payloads.has(r)).length, 0)
  const ttl = { ...rows[21], expires: 9000 }
  const after = await edit([ttl], 3001)
  assert.deepEqual(after.ids, before.ids)
  assert.equal(retired.filter((r) => payloads.has(r)).length, 1)
  assert.deepEqual((await open().getMany([ttl.id])).get(ttl.id), ttl)
  const moved = { ...rows[20], modified: 3002 }
  await edit([moved, 'row22', 'row2101'], 3002)
  assert.equal(reads.filter((r) => payloads.has(r)).length, 3)
  assert.equal(retired.filter((r) => payloads.has(r)).length, 3)
  assert.deepEqual(await collect(open().scan({ newer: 3000 })), [moved])
  assert.deepEqual(await open().getMany(['row22', 'row2101', 'row21']), new Map([[ttl.id, ttl]]))
  await inventory()
  await retireAll()
})

test('collections beyond 32 MiB retain multipart records and exact duplicate-time ordering', async () => {
  const { edit, open, inventory } = fixture()
  const payload = '界'.repeat(87381)
  const rows = Array.from({ length: 130 }, (_, i) => ({
    id: String(i).padStart(3, '0'),
    payload,
    modified: i === 0 ? 0 : 1,
  }))
  const d = await edit(rows, 1)
  assert.ok(d.bytes > 32 * 1024 * 1024)
  assert.deepEqual(await collect(open().scan({ newer: 0, older: 1 })), [])
  assert.deepEqual(await collect(open().scan({ older: 1, reverse: true })), [rows[0]])
  const ids = []
  for await (const row of open().scan({ newer: 0, reverse: true })) {
    assert.equal(row.payload, payload)
    ids.push(row.id)
  }
  assert.deepEqual(
    ids,
    rows
      .slice(1)
      .reverse()
      .map((row) => row.id),
  )
  await edit(['002', '065', { ...rows[129], payload: 'small' }], 2)
  assert.equal((await open().getMany(['002', '065', '129'])).get('129')?.payload, 'small')
  await inventory()
})

test('dense unique TTL prefix sums read a single path and cleanup is bounded', async () => {
  const { edit, open, inventory, reads, retired, payloads } = fixture()
  const rows = Array.from({ length: 12000 }, (_, i) => ({
    id: String(i),
    modified: 1,
    expires: i + 0.5,
    payload: '旧',
  }))
  const d = await edit(rows, 1)
  assert.ok('ref' in d.expiry && d.expiry.height > 1)
  assert.deepEqual(await open(9000.5).stats(), { count: 2999, bytes: 8997 })
  assert.ok(reads.length <= d.expiry.height)
  assert.ok(!reads.some((r) => payloads.has(r)))
  const next = await edit([{ id: 'a', modified: 2, payload: '' }], 2, 9000.5)
  assert.ok(next.count >= 11999 && next.count < 12001)
  assert.ok(retired.filter((r) => payloads.has(r)).length <= 2)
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
    live.sort((a, b) => compare(key(a), key(b)))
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
