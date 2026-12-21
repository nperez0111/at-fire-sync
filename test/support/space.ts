import assert from 'node:assert/strict'
import { hash, random } from '../../src/core/crypto.ts'
import { Failure } from '../../src/core/validation.ts'
import { buildSnapshot } from '../../src/space/manifest.ts'
import { collection, ref } from '../../src/space/personal.ts'
import { initialWrites, open, readSnapshot } from '../../src/space/publish.ts'
import type { Call } from '../../src/space/remote.ts'
import type { Selection, Snapshot } from '../../src/space/snapshot.ts'
import { marker } from './generation.ts'

export function counters() {
  return { calls: 0, chunks: 0, writes: 0, readBytes: 0, writtenBytes: 0, peakCalls: 0, active: 0 }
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
      stats.writes++
      const size = Buffer.byteLength(JSON.stringify(args))
      const writes = args.writes as { $type: string; rkey: string; value?: object }[]
      assert.ok(size <= 1_000_000 && writes.length <= 200)
      stats.writtenBytes += size
      assert.equal(new Set(writes.map((w) => w.rkey)).size, writes.length)
      for (const w of writes)
        if (records.has(w.rkey) === w.$type.endsWith('#create')) throw new Failure(503)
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
  const load = (selection?: Selection, request = call) =>
    open(request, did, kid, generation.digest, selection)
  const verify = () => readSnapshot(async (key) => records.get(key), head)
  return { did, head, records, call, seed, reads, load, verify, stats }
}

// Keep full request history only for publication tests, never for load measurements.
export type Write = { $type: string; rkey: string; value?: { content?: string } }
export function publication() {
  const kid = random()
  const client = space('did:plc:abcdefghijklmnopqrstuvwx', kid)
  const { head: key, records } = client
  const reads: string[] = []
  const batches: Write[][] = []
  const call: Call = async (op, args) => {
    if (op === 'getRecord') reads.push(String(args.rkey))
    const result = await client.call(op, args)
    if (op === 'applyWrites') batches.push(args.writes as Write[])
    return result
  }
  const load = (selection?: Selection, request = call) => client.load(selection, request)
  const cold = async () => (await client.verify()).state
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
  function uncached() {
    const copy = publication()
    copy.records.clear()
    for (const [id, value] of records)
      copy.records.set(id.replace(key.slice(5), copy.key.slice(5)), value)
    return copy
  }
  return { kid, key, guard, records, batches, reads, call, load, cold, uncached }
}
