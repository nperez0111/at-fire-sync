import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, random } from '../src/core/crypto.ts'
import { Failure } from '../src/core/validation.ts'
import { initialWrites, open, readSnapshot } from '../src/space/publish.ts'
import type { Call } from '../src/space/remote.ts'
import type { Selection, Snapshot } from '../src/space/snapshot.ts'
import { marker } from './generation.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
type Write = ReturnType<typeof initialWrites>[number]

function fixture() {
  const kid = random()
  const key = 'head-' + hash(kid)
  const generation = marker(did, kid).value
  const records = new Map<string, any>()
  for (const w of initialWrites(kid)) records.set(w.rkey, w.value)
  const batches: Write[][] = []
  const reads: string[] = []
  const guard = () => `guard-${hash(kid)}-${records.get(key).prefix}`
  const call: Call = async (op, args) => {
    if (op === 'getSpace')
      return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
    if (op === 'getRecord') {
      const id = String(args.rkey)
      reads.push(id)
      const value = id === 'generation' ? generation : records.get(id)
      return value ? { value } : null
    }
    assert.equal(op, 'applyWrites')
    const writes = args.writes as Write[]
    assert.ok(Buffer.byteLength(JSON.stringify(args)) <= 1_000_000)
    assert.ok(writes.length <= 200)
    assert.equal(new Set(writes.map((w) => w.rkey)).size, writes.length)
    for (const w of writes)
      if (records.has(w.rkey) === w.$type.endsWith('#create')) throw new Failure(503)
    batches.push(writes)
    for (const { rkey, value } of writes) {
      if (value) records.set(rkey, value)
      else records.delete(rkey)
    }
  }
  const load = (selection?: Selection, request = call) =>
    open(request, did, kid, generation.digest, selection)
  const cold = async () => (await readSnapshot(async (id) => records.get(id), key)).state
  function uncached() {
    const copy = fixture()
    copy.records.clear()
    for (const [id, value] of records)
      copy.records.set(id.replace(key.slice(5), copy.key.slice(5)), value)
    return copy
  }
  return { kid, key, guard, records, batches, reads, call, load, cold, uncached }
}

function profile(count = 2): Snapshot {
  const items = Object.fromEntries(
    Array.from({ length: count }, (_, n) => {
      const id = String(n)
      const payload =
        count > 2 ? Array.from({ length: 4200 }, (_, i) => hash(`${id}:${i}`)).join('') : '旧'
      return [':' + id, { id, modified: n + 1, payload }]
    }),
  )
  return { modified: count, collections: { ':tabs': { modified: count, items } } }
}

test('a reset between generation and head reads cannot reopen an empty writable store', async () => {
  const { key, records, batches, load, call, reads } = fixture()
  let markerRead = false
  const reset: Call = async (op, args) => {
    if (args.rkey === 'generation') markerRead = true
    if (args.rkey === key) {
      assert.ok(markerRead)
      records.clear()
    }
    return call(op, args)
  }
  await assert.rejects(load({ collection: 'tabs', ids: ['a'] }, reset), { status: 503 })
  assert.deepEqual(reads, ['generation', key])
  assert.deepEqual(batches, [])
  assert.equal(records.size, 0)
})

test('one random guard fences stale writers even if version and digest are reused', async () => {
  const { kid, key, guard, records, batches, call, load } = fixture()
  const sentinel = records.get(key + '-1')
  const old = guard()
  const stale = await load()
  await (await load()).commit()
  const rotation = batches.at(-1)!
  assert.ok(rotation.some((w) => w.rkey === old && !w.value))
  assert.ok(rotation.some((w) => w.rkey === guard() && w.$type.endsWith('#create')))
  assert.ok(rotation.some((w) => w.rkey === key && w.$type.endsWith('#update')))
  assert.equal(records.get(guard()).version, 2)
  assert.equal(records.get(key + '-1'), sentinel)
  // Simulate resetting and reinitializing the same account before a stale write.
  records.clear()
  await call('applyWrites', { writes: initialWrites(kid) })
  assert.notEqual(guard(), old)
  await assert.rejects(stale.commit(), { status: 503 })
  assert.equal([...records.keys()].filter((id) => id.startsWith('guard-')).length, 1)
  records.delete(key)
  await assert.rejects(load(), { status: 503 })
})

test('a lost confirmation requires the exact published head, including manifest bytes', async () => {
  const { key, load, call, cold } = fixture()
  let published = false
  const writer = await load(undefined, async (op, args) => {
    const result = await call(op, args)
    if (op === 'applyWrites' && (args.writes as Write[]).some((w) => w.rkey === key)) {
      published = true
      throw new Failure(503)
    }
    if (published && args.rkey === key) return { value: { ...result.value, manifest: '' } }
    return result
  })
  Object.assign(writer.state, profile())
  await assert.rejects(writer.commit(), { status: 503 })
  assert.deepEqual(await cold(), writer.state)
})

test('bulk import stages under the existing guard and survives lost confirmation', async () => {
  const { key, records, batches, load, call, cold, guard } = fixture()
  const initial = guard()
  let lost = false
  const store = await load(undefined, async (op, args) => {
    const result = await call(op, args)
    if (op === 'applyWrites' && records.get(key)?.version === 2) {
      lost = true
      throw new Failure(503)
    }
    return result
  })
  Object.assign(store.state, profile(14))
  await store.commit()
  assert.ok(lost)
  assert.ok(batches.length >= 3)
  for (const stage of batches.slice(0, -1)) {
    assert.ok(stage.some((w) => w.rkey === initial && w.$type.endsWith('#update')))
    assert.ok(stage.every((w) => w.rkey !== key))
  }
  assert.deepEqual(await cold(), store.state)
})

test('a superseding selective write can inherit staged chunks after a lost response', async () => {
  const { key, load, call, cold } = fixture()
  await (await load()).commit()
  const writer = await load(undefined, async (op, args) => {
    const result = await call(op, args)
    if (op === 'applyWrites' && (args.writes as Write[]).some((w) => w.rkey === key)) {
      const newer = await load({ collection: 'history', ids: [] })
      newer.state.modified = 20
      newer.state.collections[':history'] = { modified: 20, items: {} }
      await newer.commit()
      throw new Failure(503)
    }
    return result
  })
  Object.assign(writer.state, profile(10))
  await assert.rejects(writer.commit(), { status: 503 })
  assert.deepEqual((await cold()).collections[':tabs'], writer.state.collections[':tabs'])
})

test('selection pins TTL stats, streams on demand and edits only requested IDs', async () => {
  const { load, cold, batches } = fixture()
  const first = await load()
  Object.assign(first.state, profile())
  first.state.collections[':tabs'].items[':0'].expires = 10
  first.state.collections[':other'] = { modified: 1, items: {} }
  await first.commit()
  assert.deepEqual((await load()).state, first.state)
  assert.equal((await load({ info: 'collections' })).summaryScope, 'modified')
  const all = await load({ time: 10 })
  assert.equal(all.summaryScope, 'full')
  assert.equal(all.summary(10).bytes, 3)
  const stream = await load({ collection: 'tabs', stream: true, time: 10 })
  assert.deepEqual(stream.state.collections[':tabs'].items, {})
  const rows = []
  for await (const row of stream.scan({ reverse: true })) rows.push(row)
  assert.deepEqual(rows, [first.state.collections[':tabs'].items[':1']])
  await assert.rejects(stream.commit(), { status: 503 })
  const edit = await load({ collection: 'tabs', ids: ['1'], time: 9 })
  assert.equal(edit.summaryScope, 'single')
  const col = edit.state.collections[':tabs']
  col.items[':1'].payload = 'edited'
  col.items[':0'] = { id: '0', modified: 2, payload: 'unselected' }
  batches.length = 0
  await edit.commit()
  assert.equal(batches.length, 1)
  assert.ok(batches[0].some((w) => w.rkey.startsWith('chunk-') && !w.value))
  assert.equal(edit.summary(9).bytes, 9)
  assert.deepEqual(Object.keys(edit.summary(9).collections), ['tabs'])
  const saved = await cold()
  assert.deepEqual(
    saved.collections[':tabs'].items[':0'],
    first.state.collections[':tabs'].items[':0'],
  )
  assert.equal(saved.collections[':tabs'].items[':1'].payload, 'edited')
})

test('modified-only and point requests skip unrelated spilled expiry indexes', async () => {
  const { load, uncached } = fixture()
  const initial = await load()
  Object.assign(initial.state, profile())
  const items = Object.fromEntries(
    Array.from({ length: 500 }, (_, i) => [
      ':' + i,
      { id: String(i), modified: 1, payload: 'x', expires: i },
    ]),
  )
  initial.state.collections[':history'] = { modified: 1, items }
  await initial.commit()
  const cold = uncached()
  const modified = await cold.load({ info: 'collections', time: 250 })
  assert.equal(modified.summary(250).collections.history.modified, 1)
  const edit = await cold.load({ collection: 'tabs', ids: ['1'], time: 250 })
  edit.state.collections[':tabs'].items[':1'].payload = 'edited'
  await edit.commit()
  assert.equal(cold.reads.filter((id) => id.startsWith('chunk-')).length, 1)
  const counts = await cold.load({ info: 'collection_counts', time: 250 })
  assert.equal(counts.summary(250).collections.history.count, 249)
  assert.ok(cold.reads.filter((id) => id.startsWith('chunk-')).length > 1)
})

test('wipe streams more than 2,000 detached chunks in bounded batches', async () => {
  const client = fixture()
  const writer = await client.load()
  writer.state.modified = 1
  for (let i = 0; i < 2050; i++) {
    writer.state.collections[':c' + i] = {
      modified: 1,
      items: { ':a': { id: 'a', payload: String(i), modified: 1 } },
    }
  }
  await writer.commit()
  // Warm nodes could mask a traversal that deletes a directory before reading it.
  const { load, records, batches, cold } = client.uncached()
  const chunks = () => [...records.keys()].filter((id) => id.startsWith('chunk-'))
  assert.ok(chunks().length > 2000)
  await (await load({ clear: true })).commit()
  assert.equal(batches[1].length, 200)
  assert.deepEqual(chunks(), [])
  assert.deepEqual((await cold()).collections, {})
})

test('wipe publishes before any subtree traversal and retirement failure is harmless', async () => {
  const { key, load, call, cold, reads } = fixture()
  const first = await load()
  Object.assign(first.state, profile(8))
  await first.commit()
  reads.length = 0
  let published = false
  let cleanup = false
  const wipe = await load({ clear: true }, async (op, args) => {
    if (published) {
      cleanup = true
      throw new Failure(503)
    }
    const result = await call(op, args)
    if (op === 'applyWrites') published = true
    return result
  })
  assert.equal(wipe.summaryScope, 'none')
  wipe.state.modified = 9
  await wipe.commit()
  assert.deepEqual(reads, ['generation', key])
  assert.ok(published && cleanup)
  assert.equal(wipe.summaryScope, 'full')
  assert.deepEqual(await cold(), { modified: 9, collections: {} })
})
