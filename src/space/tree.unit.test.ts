import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Tree, type ChunkIO, type Root } from './tree.ts'

type Entry = [number, string]
type Change = [number, string | null]

function fixture() {
  const chunks = new Map<string, Buffer>()
  const reads: string[] = []
  const retired: string[] = []
  const io: ChunkIO = {
    checkRef(ref) {
      assert.match(ref, /^\d{66}$/)
    },
    async get(ref) {
      reads.push(ref)
      const raw = chunks.get(ref)
      assert.ok(raw)
      return raw
    },
    put(raw) {
      assert.ok(raw.length <= 48000)
      const ref = String(chunks.size).padStart(66, '0')
      chunks.set(ref, raw)
      return ref
    },
    retire(ref) {
      retired.push(ref)
    },
  }
  const tree = (root: Root<number, string> = { inline: [] }) =>
    new Tree(
      io,
      root,
      (a, b) => a - b,
      (value) => ({ count: value.length, bytes: Buffer.byteLength(value) }),
      (key, value) => {
        assert.ok(Number.isInteger(key))
        assert.equal(typeof value, 'string')
      },
    )
  return { tree, chunks, reads, retired }
}

async function collect<T>(stream: AsyncIterable<T>) {
  const values: T[] = []
  for await (const value of stream) values.push(value)
  return values
}

test('random batches match an ordered map, including duplicate edits and reversed bounds', async () => {
  const { tree, retired, chunks } = fixture()
  let current = tree()
  let seed = 89473
  const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n
  const model = new Map<number, string>()
  for (let round = 0; round < 60; round++) {
    const changes: Change[] = []
    for (let i = 0; i < 60; i++) {
      const key = random(800)
      const value = random(3) ? '雪'.repeat(random(350)) : null
      changes.push([key, value])
      if (value === null) model.delete(key)
      else model.set(key, value)
    }
    const old = await collect(current.refs())
    const before = chunks.size
    retired.length = 0
    current = tree(await current.edit(changes))
    const next = new Set(await collect(current.refs()))
    assert.deepEqual(retired.sort(), old.filter((ref) => !next.has(ref)).sort())
    assert.equal(next.size, old.length - retired.length + chunks.size - before)
    const expected = [...model].sort(([a], [b]) => a - b)
    assert.deepEqual(await collect(current.scan()), expected)
    const key = random(900)
    assert.deepEqual(
      await current.get(key),
      expected.find(([k]) => k === key),
    )
    assert.deepEqual(
      await current.seekGE(key),
      expected.find(([k]) => k >= key),
    )
    assert.deepEqual(
      await collect(current.scan({ gt: key, lte: 600, reverse: true })),
      expected.filter(([k]) => k > key && k <= 600).reverse(),
    )
    assert.deepEqual(
      await collect(current.scan({ gte: 200, lt: key })),
      expected.filter(([k]) => k >= 200 && k < key),
    )
    const text = expected
      .filter(([k]) => k <= key)
      .map(([, v]) => v)
      .join('')
    assert.deepEqual(await current.prefix(key), {
      count: text.length,
      bytes: Buffer.byteLength(text),
    })
  }
})

test('deleting a leading range leaves distant pages unread and shared', async () => {
  const { tree, reads, retired } = fixture()
  const entries = Array.from({ length: 110 }, (_, i): Entry => [i, 'a'.repeat(1000)])
  const original = tree(await tree().edit(entries))
  const old = await collect(original.refs())
  reads.length = 0
  const edited = tree(await original.edit(entries.slice(0, 24).map(([k]) => [k, null])))
  assert.ok(reads.length <= 3)
  const untouched = old.filter((ref) => !reads.includes(ref))
  assert.ok(untouched.length >= 2)
  assert.ok(retired.length <= 3)
  const refs = new Set(await collect(edited.refs()))
  for (const ref of untouched) assert.ok(refs.has(ref))
  assert.deepEqual(retired.sort(), old.filter((ref) => !refs.has(ref)).sort())
  assert.deepEqual(await collect(edited.scan()), entries.slice(24))
})

test('multi-level edits copy one path, preserve snapshots and collapse back to inline', async () => {
  const { tree, chunks, reads, retired } = fixture()
  const entries = Array.from({ length: 40000 }, (_, i): Entry => [i, 'a'.repeat(320)])
  const root = await tree().edit(entries)
  assert.ok('height' in root && root.height >= 3)
  const original = tree(root)
  const before = chunks.size
  const edited = tree(
    await original.edit([
      [20001, 'x'],
      [20000, 'y'],
    ]),
  )
  assert.ok(reads.length <= root.height)
  assert.ok(chunks.size - before <= root.height)
  assert.ok(retired.length <= root.height)
  reads.length = 0
  assert.deepEqual(await edited.prefix(20001), { count: 6400002, bytes: 6400002 })
  assert.ok(reads.length <= root.height)
  assert.deepEqual(await original.get(20001), entries[20001])
  assert.deepEqual(await edited.get(20001), [20001, 'x'])
  assert.deepEqual(await original.get(20000), entries[20000])
  assert.deepEqual(await edited.get(20000), [20000, 'y'])
  const refs = await collect(edited.refs())
  const live = new Set(refs)
  assert.deepEqual(
    retired.sort(),
    (await collect(original.refs())).filter((ref) => !live.has(ref)).sort(),
  )
  retired.length = 0
  const size = chunks.size
  const remaining = await edited.edit(entries.slice(1).map(([k]) => [k, null]))
  assert.deepEqual(remaining, { inline: [entries[0]] })
  assert.equal(chunks.size, size)
  assert.deepEqual(retired.sort(), refs.sort())
  assert.deepEqual(await tree(remaining).edit([[0, null]]), { inline: [] })
})

test('rejects extra root fields and invalid references before reading', () => {
  const { tree, reads } = fixture()
  for (const root of [
    { inline: [], extra: true },
    { ref: '0'.repeat(66), height: 1, extra: true },
  ])
    assert.throws(() => tree(root), { status: 503 })
  assert.throws(() => tree({ ref: 'bad', height: 1 }), /match/)
  assert.deepEqual(reads, [])
})

test('rejects invalid rows, malformed chunks, inconsistent child totals and oversized entries', async () => {
  const { tree, chunks } = fixture()
  assert.throws(() =>
    tree({
      inline: [
        [1, 'a'],
        [1, 'b'],
      ],
    }),
  )
  await assert.rejects(tree().edit([[1, '雪'.repeat(16000)]]))
  const root = await tree().edit([
    [1, 'a'.repeat(31000)],
    [2, 'b'.repeat(31000)],
  ])
  assert.ok('ref' in root)
  const node = JSON.parse(chunks.get(root.ref)!.toString())
  node[1][0][3]++
  chunks.set(root.ref, Buffer.from(JSON.stringify(node)))
  await assert.rejects(tree(root).get(1))
  for (const raw of ['{', '[2,[]]', '[1,[[1,"x"]]]', '[2,[[1,2,"ref",-1,0]]]', ' '.repeat(48001)]) {
    chunks.set(root.ref, Buffer.from(raw))
    await assert.rejects(tree(root).get(1))
  }
})
