import { marker } from './generation.ts'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { test } from 'vitest'
import { Failure } from '../src/core/validation.ts'
import { hash, random } from '../src/core/crypto.ts'
import { encode, restore } from '../src/space/manifest.ts'
import { open, readSnapshot } from '../src/space/publish.ts'
import { type Snapshot } from '../src/space/snapshot.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
function fixture() {
  const kid = random()
  const key = 'head-' + hash(kid)
  const records = new Map<string, any>()
  const reads: string[] = []
  const writes: any[] = []
  const call = async (op: string, args: any) => {
    if (op === 'getSpace')
      return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
    if (op === 'getRecord') {
      reads.push(args.rkey)
      if (args.rkey === 'generation') return marker(did, kid)
      return records.has(args.rkey) ? { value: records.get(args.rkey) } : null
    }
    assert.equal(op, 'applyWrites')
    assert.ok(Buffer.byteLength(JSON.stringify(args)) <= 1_000_000)
    assert.ok(args.writes.length <= 200)
    for (const w of args.writes)
      if (w.$type.endsWith('#create') === records.has(w.rkey)) throw new Failure(503)
    writes.push(...args.writes)
    for (const w of args.writes) {
      if (w.value) records.set(w.rkey, w.value)
      else records.delete(w.rkey)
    }
  }
  const cold = async () => (await readSnapshot(async (k) => records.get(k), key)).state
  const load = (request = call) => open(request, did, kid, marker(did, kid).value.digest)
  return { key, records, reads, writes, call, cold, load }
}

function profile(count: number): Snapshot {
  const items = Object.fromEntries(
    Array.from({ length: count }, (_, i) => {
      const id = String(i)
      return [':' + id, { id, modified: 1, payload: hash(id).repeat(4600) }]
    }),
  )
  return {
    modified: 1,
    collections: {
      ':history': { modified: 1, items },
      ':tabs': { modified: 1, items: { ':a': { id: 'a', modified: 1, payload: '旧' } } },
    },
  }
}

test('large profiles: warm reads fetch only the marker and head; edits reuse immutable chunks', async () => {
  const { load, cold, reads, writes, records, key } = fixture()
  const first = await load()
  Object.assign(first.state, profile(26))
  await first.commit()
  assert.deepEqual(await cold(), first.state)
  reads.length = writes.length = 0
  const edit = await load()
  assert.deepEqual(reads, ['generation', key])
  edit.state.collections[':tabs'].items[':a'].payload = 'new'
  assert.deepEqual((await load()).state, first.state)
  await edit.commit()
  assert.equal(writes.filter((w) => w.value?.content).length, 1)
  assert.equal(writes.filter((w) => !w.value).length, 1)
  assert.deepEqual(await cold(), edit.state)
  const change = await load()
  writes.length = 0
  const row = change.state.collections[':history'].items[':0']
  row.payload = 'a' + row.payload.slice(1)
  await change.commit()
  assert.equal(writes.filter((w) => w.value?.content).length, 1)
  const clear = await load()
  clear.state.collections = {}
  await clear.commit()
  assert.deepEqual(await cold(), clear.state)
  assert.ok([...records.keys()].every((k) => k.startsWith(key)))
})

test('unsupported heads fail before fetching chunks or writing', async () => {
  const { load, key, records, reads, writes } = fixture()
  const { data } = encode(profile(0), new Map())
  records.set(key, { format: 4, prefix: random(), version: 1, manifest: data, digest: hash(data) })
  await assert.rejects(load(), { status: 409 })
  assert.deepEqual(reads, ['generation', key])
  assert.deepEqual(writes, [])
})

test('invalid manifest maps, page bounds and expiry totals fail before any chunk read', async () => {
  const { index } = encode(profile(0), new Map())
  const col = index.collections[':tabs']
  const page = col.pages[0]
  for (const collections of [
    [],
    { ['__proto__']: col },
    { ':tabs': { ...col, modified: 2 } },
    ...[
      { chunks: [] },
      { min: 2 },
      { max: 2 },
      { count: 0 },
      { expires: [{ time: 1, count: 2, bytes: 3 }] },
      { expires: [{ time: 1, count: 1, bytes: 4 }] },
    ].map((fields) => ({ ':tabs': { ...col, pages: [{ ...page, ...fields }] } })),
  ]) {
    const data = deflateRawSync(JSON.stringify({ modified: 1, collections })).toString('base64')
    await assert.rejects(
      restore(data, hash(data), async () => assert.fail('chunk read')),
      { status: 503 },
    )
  }
})

test('valid chunk digests cannot hide bad page content or incorrect summaries', async () => {
  const { index, added } = encode(profile(0), new Map())
  const page = index.collections[':tabs'].pages[0]
  const original = added.get(page.chunks[0])!
  for (const raw of [
    '{"__proto__":{"id":"a","modified":1,"payload":"x"}}',
    '[{"id":"a","modified":1,"payload":"x"}]',
    '{}'.padEnd(48001),
    Buffer.from(original, 'base64').toString(),
  ]) {
    const content = Buffer.from(raw).toString('base64')
    const ref = hash(content) + '-' + random().slice(0, 22)
    Object.assign(page, { chunks: [ref], length: Buffer.byteLength(raw), bytes: 1 })
    const data = deflateRawSync(JSON.stringify(index)).toString('base64')
    await assert.rejects(
      restore(data, hash(data), async () => ({ content })),
      { status: 503 },
    )
  }
})

test('validation preserves serialized item order for unchanged chunk reuse', async () => {
  const { data, added } = encode(profile(0), new Map())
  const { state, refs } = await restore(data, hash(data), async (ref) => ({
    content: added.get(ref),
  }))
  const next = encode(state, refs)
  assert.equal(next.data, data)
  assert.equal(next.added.size, 0)
})

test('manifest publication is atomic and a lost publish response is reconciled', async () => {
  const { load, call, key, records, cold } = fixture()
  const first = await load()
  Object.assign(first.state, profile(0))
  await first.commit()
  const failed = await load(async (op, args) => {
    if (op === 'applyWrites') throw new Failure(503)
    return call(op, args)
  })
  failed.state.collections[':tabs'].items[':a'].payload = 'new'
  await assert.rejects(failed.commit(), { status: 503 })
  assert.deepEqual(await cold(), first.state)
  const retry = await load(async (op, args) => {
    const result = await call(op, args)
    if (op === 'applyWrites') throw new Failure(503)
    return result
  })
  Object.assign(retry.state, failed.state)
  await retry.commit()
  assert.equal(records.get(key).version, 2)
  assert.equal(records.get(key).format, 3)
  assert.deepEqual(await cold(), failed.state)
})

test('interrupted staging cleans only its own keys and competing publishes stay fenced', async () => {
  const { load, call, records, cold } = fixture()
  const first = await load()
  Object.assign(first.state, profile(0))
  await first.commit()
  const before = new Map(records)
  let batches = 0
  const interrupted = await load(async (op, args) => {
    const result = await call(op, args)
    if (op === 'applyWrites' && ++batches === 2) throw new Failure(503)
    return result
  })
  Object.assign(interrupted.state, profile(10))
  await assert.rejects(interrupted.commit(), { status: 503 })
  assert.deepEqual(records, before)
  const a = await load(),
    b = await load()
  Object.assign(a.state, profile(10))
  Object.assign(b.state, profile(10))
  const results = await Promise.allSettled([a.commit(), b.commit()])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.deepEqual(await cold(), a.state)
})

function smallCollections() {
  const state: Snapshot = { modified: 1, collections: {} }
  for (let i = 0; i < 12; i++) {
    state.collections[':c' + i] = {
      modified: 1,
      items: { ':a': { id: 'a', modified: 1, payload: String(i) } },
    }
  }
  state.collections[':copy'] = state.collections[':c0']
  return { state, ...encode(state, new Map()) }
}

test('cold reads share six slots across collections and refill without a batch barrier', async () => {
  const { state, data, added, bytes } = smallCollections()
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const result = restore(data, hash(data), async (ref) => {
    if (++calls !== 6) await wait
    return { content: added.get(ref) }
  })
  await new Promise((resolve) => setImmediate(resolve))
  const started = calls
  release()
  const restored = await result
  assert.equal(started, 7)
  assert.equal(calls, 12)
  assert.equal(restored.bytes, bytes)
  assert.deepEqual(restored.state, state)
})

test('a failed cold read stops queued collections even as outstanding reads finish', async () => {
  const { data, added } = smallCollections()
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const result = restore(data, hash(data), async (ref) => {
    if (++calls === 3) return null
    await wait
    return { content: added.get(ref) }
  })
  await assert.rejects(result, { status: 503 })
  release()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 6)
})

test('cold readers reject bad content, missing chunks and tampered manifests', async () => {
  const { load, cold, records, key } = fixture()
  const store = await load()
  Object.assign(store.state, profile(0))
  await store.commit()
  const chunk = [...records.keys()].find((k) => k.startsWith('chunk-'))!
  const original = records.get(chunk)
  records.set(chunk, { content: 'e30=' + original.content })
  await assert.rejects(cold(), { status: 503 })
  records.delete(chunk)
  await assert.rejects(cold(), { status: 503 })
  records.set(chunk, original)
  records.get(key).manifest += ' '
  await assert.rejects(load(), { status: 503 })
})

test('a superseded lost response never collects chunks inherited by a later commit', async () => {
  const { load, cold, call, key } = fixture()
  const writer = await load(async (op, args) => {
    const result = await call(op, args)
    if (op === 'applyWrites' && args.writes.some((w: any) => w.rkey === key)) {
      const successor = await load()
      successor.state.modified = 2
      await successor.commit()
      throw new Failure(503)
    }
    return result
  })
  Object.assign(writer.state, profile(10))
  await assert.rejects(writer.commit(), { status: 503 })
  assert.deepEqual(await cold(), { ...writer.state, modified: 2 })
})

test('oversized profiles fail before staging and retain the prior revision', async () => {
  const { load, cold, writes } = fixture()
  const first = await load()
  Object.assign(first.state, profile(0))
  await first.commit()
  writes.length = 0
  const next = await load()
  Object.assign(next.state, profile(170))
  await assert.rejects(next.commit(), { status: 413 })
  assert.equal(writes.length, 0)
  assert.deepEqual(await cold(), first.state)
})
