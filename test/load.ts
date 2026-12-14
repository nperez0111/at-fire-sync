// Run in a fresh process for an empty chunk cache. See docs/load.md.
import assert from 'node:assert/strict'
import { hash } from '../src/core/crypto.ts'
import { encode } from '../src/space/manifest.ts'
import { ref } from '../src/space/personal.ts'
import { open, readSnapshot } from '../src/space/publish.ts'
import type { Call } from '../src/space/remote.ts'
import type { Collection } from '../src/space/snapshot.ts'
import { marker } from './generation.ts'

const accounts = Number(process.env.ACCOUNTS ?? 4)
const rows = Number(process.env.HISTORY_ROWS ?? 12000)
const latency = Number(process.env.PDS_LATENCY_MS ?? 5)
assert.ok(Number.isSafeInteger(accounts) && accounts > 0)
assert.ok(Number.isSafeInteger(rows) && rows > 0 && rows <= 40000)
assert.ok(Number.isSafeInteger(latency) && latency >= 0)

// Use the same key id across Spaces to exercise account scoping.
const kid = 'load'
const head = 'head-' + hash(kid)
const middle = Math.floor(rows / 2)
function payload(did: string, index: number, version: number) {
  return hash(`${did}:${index}:${version}`).repeat(17)
}

function counters() {
  return { calls: 0, chunks: 0, readBytes: 0, writtenBytes: 0, peakCalls: 0 }
}
let stats = counters()
let active = 0

function seed(_: unknown, index: number) {
  const suffix = index
    .toString(26)
    .replace(/[0-9a-p]/g, (digit) => String.fromCharCode(97 + parseInt(digit, 26)))
  const did = 'did:plc:' + suffix.padStart(24, 'a')
  const items: Collection['items'] = {}
  for (let i = 0; i < rows; i++) {
    const id = String(i)
    items[':' + id] = { id, modified: 1, payload: payload(did, i, 1) }
  }
  // Encode without commit so the first open really must fetch every chunk.
  const { data, added, bytes } = encode(
    { modified: 1, collections: { ':history': { modified: 1, items } } },
    new Map(),
  )
  const records = new Map<string, object>()
  records.set('generation', marker(did, kid).value)
  records.set(head, {
    format: 2,
    version: 1,
    prefix: '0'.repeat(64),
    manifest: data,
    digest: hash(data),
  })
  records.set(head + '-1', { version: 1 })
  for (const [key, content] of added) records.set(`chunk-${hash(kid)}-${key}`, { content })

  const call: Call = async (op, args) => {
    assert.equal(args.space, ref(did))
    stats.calls++
    stats.peakCalls = Math.max(stats.peakCalls, ++active)
    if (latency) await new Promise((resolve) => setTimeout(resolve, latency))
    active--
    if (op === 'applyWrites') {
      const size = Buffer.byteLength(JSON.stringify(args))
      const writes = args.writes as { $type: string; rkey: string; value?: object }[]
      assert.ok(size < 1000000 && writes.length <= 100)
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
    if (key.startsWith('chunk-')) stats.chunks++
    const result =
      op === 'getSpace'
        ? { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
        : records.has(key)
          ? { value: records.get(key) }
          : null
    stats.readBytes += Buffer.byteLength(JSON.stringify(result))
    return result
  }
  return { did, call, records, bytes, chunks: added.size }
}

const clients = Array.from({ length: accounts }, seed)
const totalChunks = clients.reduce((sum, c) => sum + c.chunks, 0)
const profileBytes = clients.reduce((sum, c) => sum + c.bytes, 0)
console.log({ node: process.version, accounts, rows, latency, profileBytes, totalChunks })
for (const phase of ['cold', 'repeat', 'edit', 'reopen']) {
  stats = counters()
  const start = performance.now()
  await Promise.all(
    clients.map(async ({ did, call }) => {
      const store = await open(call, did, kid, marker(did, kid).value.digest)
      const history = store.state.collections[':history']
      const item = history.items[':' + middle]
      assert.equal(item.payload, payload(did, middle, phase === 'reopen' ? 2 : 1))
      if (phase === 'edit') {
        store.state.modified = history.modified = item.modified = 2
        item.payload = payload(did, middle, 2)
        await store.commit()
      }
    }),
  )
  const ms = Math.round(performance.now() - start)
  assert.equal(active, 0)
  if (phase === 'cold') assert.equal(stats.chunks, totalChunks)
  if (phase !== 'edit') assert.equal(stats.calls, accounts * 3 + stats.chunks)
  console.log({ phase, ...stats, ms, peakMiB: Math.ceil(process.resourceUsage().maxRSS / 1024) })
}

// Bypass the cache and check every persisted row outside measured phases.
for (const { did, records } of clients) {
  const { state, version } = await readSnapshot(async (key) => records.get(key), head)
  assert.equal(version, 2)
  const { items } = state.collections[':history']
  assert.equal(Object.keys(items).length, rows)
  for (let i = 0; i < rows; i++) {
    const modified = i === middle ? 2 : 1
    assert.equal(items[':' + i].modified, modified)
    assert.equal(items[':' + i].payload, payload(did, i, modified))
  }
}
