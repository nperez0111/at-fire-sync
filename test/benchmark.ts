// Deterministic opaque records. Measures JSON bodies, not HTTP/TLS overhead.
import assert from 'node:assert/strict'
import { hash } from '../src/core/crypto.ts'
import { buildSnapshot } from '../src/space/manifest.ts'
import { collection, ref } from '../src/space/personal.ts'
import { initialWrites, open, readSnapshot } from '../src/space/publish.ts'
import type { Call } from '../src/space/remote.ts'
import type { Selection, Snapshot } from '../src/space/snapshot.ts'
import { marker } from './generation.ts'

export function counters() {
  return { calls: 0, chunks: 0, readBytes: 0, writtenBytes: 0, peakCalls: 0, active: 0 }
}

// Shared by the benchmarks and page tests. Seed without warming the reader cache.
export function space(did: string, kid: string, stats = counters(), latency = 0) {
  const head = 'head-' + hash(kid)
  const generation = marker(did, kid).value
  const records = new Map<string, any>()
  for (const { rkey, value } of initialWrites(kid)) records.set(rkey, value)
  const reads: string[] = []
  async function seed(state: Snapshot) {
    const encoded = await buildSnapshot(state)
    const { data, added } = encoded
    records.clear()
    records.set(head, {
      $type: collection,
      format: 3,
      version: 1,
      prefix: '0'.repeat(64),
      manifest: data,
      digest: hash(data),
    })
    records.set(head + '-1', { $type: collection, version: 1 })
    records.set(`guard-${hash(kid)}-${'0'.repeat(64)}`, { $type: collection, version: 1 })
    for (const [key, content] of added)
      records.set(`chunk-${hash(kid)}-${key}`, { $type: collection, content })
    return { ...encoded, bytes: Buffer.byteLength(JSON.stringify(state)) }
  }
  const call: Call = async (op, args) => {
    assert.equal(args.space, ref(did))
    stats.calls++
    stats.peakCalls = Math.max(stats.peakCalls, ++stats.active)
    if (latency) await new Promise((resolve) => setTimeout(resolve, latency))
    stats.active--
    if (op === 'applyWrites') {
      const size = Buffer.byteLength(JSON.stringify(args))
      const writes = args.writes as { $type: string; rkey: string; value?: object }[]
      assert.ok(size <= 1_000_000 && writes.length <= 200)
      stats.writtenBytes += size
      for (const w of writes) assert.equal(records.has(w.rkey), !w.$type.endsWith('#create'))
      for (const { rkey, value } of writes) {
        if (value) records.set(rkey, value)
        else records.delete(rkey)
      }
      return {}
    }
    assert.ok(op === 'getSpace' || op === 'getRecord')
    const key = String(args.rkey)
    if (key.startsWith('chunk-')) {
      reads.push(key)
      stats.chunks++
    }
    const value = key === 'generation' ? generation : records.get(key)
    const result =
      op === 'getSpace'
        ? { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
        : value
          ? { value }
          : null
    stats.readBytes += Buffer.byteLength(JSON.stringify(result))
    return result
  }
  const load = (selection?: Selection) => open(call, did, kid, generation.digest, selection)
  const verify = () => readSnapshot(async (key) => records.get(key), head)
  return { did, head, records, call, seed, reads, load, verify, stats }
}

if (import.meta.main) {
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const latency = Number(process.env.PDS_LATENCY_MS ?? 0)
  const stats = counters()
  const client = space(did, 'benchmark', stats, latency)
  const state: Snapshot = { modified: 3400, collections: {} }
  for (const [name, n] of [
    ['history', 3400],
    ['bookmarks', 500],
  ] as const) {
    const items = Object.fromEntries(
      Array.from({ length: n }, (_, i) => {
        const id = name + i
        return [':' + id, { id, modified: i + 1, payload: hash(id).repeat(20) }]
      }),
    )
    state.collections[':' + name] = { modified: n, items }
  }
  for (const phase of ['initial', 'metadata', 'recent-cold', 'recent-warm', 'edit', 'reopen']) {
    Object.assign(stats, counters())
    const start = performance.now()
    if (phase === 'initial') {
      // Publish into another namespace so subsequent reads start cold.
      const writer = space('did:plc:bbbbbbbbbbbbbbbbbbbbbbbb', 'benchmark', stats, latency)
      const store = await writer.load()
      Object.assign(store.state, state)
      await store.commit()
      client.records.clear()
      for (const [k, v] of writer.records) client.records.set(k, v)
    } else if (phase === 'metadata') {
      const store = await client.load({})
      assert.equal(store.summary(store.time).collections.history.count, 3400)
      assert.equal(stats.chunks, 0)
    } else if (phase.startsWith('recent')) {
      const store = await client.load({
        collection: 'history',
        limit: 101,
        time: Date.now() / 1000,
      })
      assert.equal(store.state.collections[':history'].items[':history3399'].modified, 3400)
      if (phase === 'recent-warm') assert.equal(stats.chunks, 0)
      else assert.ok(stats.chunks > 0)
    } else {
      const store = await client.load({ collection: 'bookmarks', ids: ['bookmarks250'] })
      const bookmarks = store.state.collections[':bookmarks']
      const item = bookmarks.items[':bookmarks250']
      if (phase === 'edit') {
        store.state.modified = bookmarks.modified = item.modified = 3401
        item.payload = hash('edited').repeat(20)
        await store.commit()
      } else assert.equal(item.payload, hash('edited').repeat(20))
    }
    console.log({ phase, ...stats, ms: Math.round(performance.now() - start) })
  }
  const { state: saved } = await client.verify()
  assert.deepEqual(saved.collections[':history'], state.collections[':history'])
  assert.equal(
    saved.collections[':bookmarks'].items[':bookmarks250'].payload,
    hash('edited').repeat(20),
  )
}
