import { marker } from './generation.ts'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { test } from 'vitest'
import { Failure } from '../src/core/validation.ts'
import { hash, random } from '../src/core/crypto.ts'
import { Chunks } from '../src/space/chunks.ts'
import { buildSnapshot, decodeManifest, verifySnapshot } from '../src/space/manifest.ts'
import { pack, readPage, validatePage } from '../src/space/pages.ts'
import { initialWrites, open, readSnapshot } from '../src/space/publish.ts'
import { type Selection, type Snapshot } from '../src/space/snapshot.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
function fixture() {
  const kid = random()
  const key = 'head-' + hash(kid)
  const records = new Map<string, any>()
  for (const { rkey, value } of initialWrites(kid)) records.set(rkey, value)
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
  const load = (request = call, selection?: Selection) =>
    open(request, did, kid, marker(did, kid).value.digest, selection)
  function guard() {
    const head = records.get(key)
    const current = `guard-${hash(kid)}-${head.prefix}`
    assert.deepEqual(
      [...records.keys()].filter((k) => k.startsWith('guard-')),
      [current],
    )
    assert.equal(records.get(current).version, head.version)
    assert.equal(records.get(key + '-1').version, 1)
    return current
  }
  return { key, records, reads, writes, call, cold, load, guard }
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
  const { load, cold, reads, writes, records, key, guard } = fixture()
  const first = await load()
  Object.assign(first.state, profile(26))
  await first.commit()
  const initial = guard()
  assert.deepEqual(await cold(), first.state)
  reads.length = writes.length = 0
  const edit = await load(undefined, { collection: 'tabs', ids: ['a'] })
  assert.deepEqual(reads, ['generation', key])
  edit.state.collections[':tabs'].items[':a'].payload = 'new'
  assert.deepEqual((await load()).state, first.state)
  await edit.commit()
  assert.notEqual(guard(), initial)
  assert.equal(writes.filter((w) => w.value?.content).length, 1)
  assert.equal(writes.filter((w) => !w.value && w.rkey.startsWith('chunk-')).length, 1)
  first.state.collections[':tabs'].items[':a'].payload = 'new'
  assert.deepEqual(await cold(), first.state)
  const change = await load(undefined, { collection: 'history', ids: ['0'] })
  writes.length = 0
  const row = change.state.collections[':history'].items[':0']
  row.payload = '!' + row.payload.slice(1)
  await change.commit()
  const created = writes.filter((w) => w.value?.content).length
  assert.ok(created > 0 && created < 26)
  first.state.collections[':history'].items[':0'].payload = row.payload
  assert.deepEqual(await cold(), first.state)
  const clear = await load(undefined, { clear: true })
  await clear.commit()
  assert.deepEqual((await cold()).collections, {})
  assert.deepEqual(new Set(records.keys()), new Set([key, key + '-1', guard()]))
})

test('unsupported heads fail before fetching chunks or writing', async () => {
  const { load, key, records, reads, writes } = fixture()
  const { data } = await buildSnapshot(profile(0))
  records.set(key, {
    format: 999,
    prefix: random(),
    version: 1,
    manifest: data,
    digest: hash(data),
  })
  await assert.rejects(load(), { status: 409 })
  assert.deepEqual(reads, ['generation', key])
  assert.deepEqual(writes, [])
})

test('invalid roots and inline collection descriptors fail before any chunk read', async () => {
  const { data, digest } = await buildSnapshot(profile(0))
  const root = decodeManifest(data, digest).collections
  assert.ok('inline' in root)
  const col = root.inline.find(([name]) => name === 'tabs')![1]
  for (const collections of [
    [],
    { ref: 'invalid', height: 1 },
    { inline: [[':tabs', col]] },
    {
      inline: [
        ['tabs', col],
        ['tabs', col],
      ],
    },
    ...[{ modified: 2 }, { count: -1 }, { bytes: -1 }].map((fields) => ({
      inline: [['tabs', { ...col, ...fields }]],
    })),
  ]) {
    const data = deflateRawSync(JSON.stringify({ modified: 1, collections })).toString('base64')
    await assert.rejects(
      verifySnapshot({ manifest: data, digest: hash(data) }, async () => assert.fail('chunk read')),
      { status: 503 },
    )
  }
})

test('valid chunk digests cannot hide bad page content or incorrect summaries', async () => {
  const io = new Chunks(async () => assert.fail('unexpected fetch'))
  const row = profile(0).collections[':tabs'].items[':a']
  const [[last, page]] = [...pack(io, [row])]
  for (const fields of [{ chunks: [] }, { first: [2, 'a'] }, { count: 0 }, { expires: -1 }])
    assert.throws(() => validatePage(last, { ...page, ...fields } as typeof page), { status: 503 })
  for (const raw of [
    '{"__proto__":{"id":"a","modified":1,"payload":"x"}}',
    JSON.stringify([{ ...row, id: 'b' }]),
    JSON.stringify([{ ...row, payload: 'xxx', expires: 5 }]),
    JSON.stringify([{ ...row, payload: 'x' }]),
  ]) {
    const forged = { ...page, chunks: [io.put(Buffer.from(raw))], length: Buffer.byteLength(raw) }
    validatePage(last, forged)
    await assert.rejects(readPage(io, last, forged), { status: 503 })
  }
})

test('offline verification preserves serialized item order and accounts for every chunk', async () => {
  const original = profile(3)
  const { data, digest, added } = await buildSnapshot(original)
  const { state, refs } = await verifySnapshot({ manifest: data, digest }, async (ref) => ({
    content: added.get(ref),
  }))
  assert.deepEqual(refs, new Set(added.keys()))
  assert.deepEqual(state, original)
  assert.equal(
    JSON.stringify(state.collections[':tabs'].items),
    JSON.stringify(original.collections[':tabs'].items),
  )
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
  assert.equal(records.get(key).version, 3)
  assert.equal(records.get(key).format, 3)
  assert.deepEqual(await cold(), failed.state)
})

test('interrupted staging cleans only its own keys and competing publishes stay fenced', async () => {
  const { load, call, records, cold, guard } = fixture()
  const first = await load()
  Object.assign(first.state, profile(0))
  await first.commit()
  const before = new Map(records)
  const previous = guard()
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
  b.state.collections[':tabs'].items[':a'].payload = 'competing edit'
  const results = await Promise.allSettled([a.commit(), b.commit()])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.notEqual(guard(), previous)
  assert.deepEqual(await cold(), results[0].status === 'fulfilled' ? a.state : b.state)
})

test('cold chunk reads coalesce and refill six slots without a batch barrier', async () => {
  const { added } = await buildSnapshot(profile(3))
  const refs = [...added.keys()]
  assert.ok(refs.length > 7)
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const io = new Chunks(async (ref) => {
    if (++calls !== 6) await wait
    return { content: added.get(ref) }
  })
  const result = Promise.all([...refs, refs[0]].map((ref) => io.get(ref)))
  await new Promise((resolve) => setImmediate(resolve))
  const started = calls
  release()
  const chunks = await result
  assert.equal(started, 7)
  assert.equal(calls, refs.length)
  assert.deepEqual(chunks[0], chunks.at(-1))
  assert.notEqual(chunks[0], chunks.at(-1))
})

test('failed cold reads release all slots and can be retried without poisoned cache entries', async () => {
  const { added } = await buildSnapshot(profile(3))
  const refs = [...added.keys()]
  let missing = true
  const io = new Chunks(async (ref) => {
    return missing ? null : { content: added.get(ref) }
  })
  await Promise.all(refs.map((ref) => assert.rejects(io.get(ref), { status: 503 })))
  missing = false
  for (const ref of refs) assert.equal((await io.get(ref)).toString('base64'), added.get(ref))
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
  const initial = await load()
  Object.assign(initial.state, profile(0))
  await initial.commit()
  const writer = await load(async (op, args) => {
    const result = await call(op, args)
    if (op === 'applyWrites' && args.writes.some((w: any) => w.rkey === key)) {
      const successor = await load(undefined, { collection: 'tabs', ids: ['a'] })
      successor.state.modified = 2
      successor.state.collections[':tabs'].modified = 2
      await successor.commit()
      throw new Failure(503)
    }
    return result
  })
  Object.assign(writer.state, profile(10))
  await assert.rejects(writer.commit(), { status: 503 })
  writer.state.collections[':tabs'].modified = 2
  assert.deepEqual(await cold(), { ...writer.state, modified: 2 })
})

test(
  'profiles beyond 32 MiB publish in bounded batches and remain readable',
  { timeout: 30000 },
  async () => {
    const { load, cold, writes, guard } = fixture()
    const first = await load()
    Object.assign(first.state, profile(0))
    await first.commit()
    writes.length = 0
    const next = await load()
    Object.assign(next.state, profile(170))
    await next.commit()
    assert.ok(next.usage.bytes > 32 * 1024 * 1024)
    assert.ok(next.usage.manifest <= next.usage.manifestLimit)
    assert.ok(writes.filter((w) => w.value?.content).length > 200)
    guard()
    assert.deepEqual(await cold(), next.state)
  },
)
