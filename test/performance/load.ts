// Run in a fresh process for an empty chunk cache. See docs/load.md.
import assert from 'node:assert/strict'
import { hash } from '../../src/core/crypto.ts'
import type { Collection } from '../../src/space/snapshot.ts'
import { counters, space } from '../support/space.ts'

const accounts = Number(process.env.ACCOUNTS ?? 4)
const rows = Number(process.env.HISTORY_ROWS ?? 12000)
const latency = Number(process.env.PDS_LATENCY_MS ?? 5)
assert.ok(Number.isSafeInteger(accounts) && accounts > 0)
assert.ok(Number.isSafeInteger(rows) && rows > 0)
assert.ok(Number.isSafeInteger(latency) && latency >= 0)

// Use the same key id across Spaces to exercise account scoping.
const kid = 'load'
const middle = Math.floor(rows / 2)
function payload(did: string, index: number, version: number) {
  return hash(`${did}:${index}:${version}`).repeat(17)
}

const stats = counters()
const recent = Math.min(rows, 101)
// Reproducible scattered IDs, with a different access pattern from recent Sync.
let random = 42
const scattered = new Set<string>()
while (scattered.size < Math.min(rows, 100)) {
  random = (Math.imul(random, 1664525) + 1013904223) >>> 0
  scattered.add(String(Math.floor((random / 2 ** 32) * rows)))
}

async function seed(index: number) {
  const suffix = index
    .toString(26)
    .replace(/[0-9a-p]/g, (digit) => String.fromCharCode(97 + parseInt(digit, 26)))
  const did = 'did:plc:' + suffix.padStart(24, 'a')
  const items: Collection['items'] = {}
  for (let i = 0; i < rows; i++) {
    const id = String(i)
    items[':' + id] = { id, modified: i + 1, payload: payload(did, i, 1) }
  }
  const client = space(did, kid, stats, latency)
  const { bytes, added } = await client.seed({
    modified: rows,
    collections: { ':history': { modified: rows, items } },
  })
  return { ...client, bytes, chunks: added.size }
}

const clients = []
for (let index = 0; index < accounts; index++) clients.push(await seed(index))
const totalChunks = clients.reduce((sum, c) => sum + c.chunks, 0)
const profileBytes = clients.reduce((sum, c) => sum + c.bytes, 0)
console.log({ node: process.version, accounts, rows, latency, profileBytes, totalChunks })
for (const phase of [
  'metadata',
  'recent-cold',
  'recent-warm',
  'edit',
  'reopen',
  'scattered',
  'full',
  'repeat',
]) {
  Object.assign(stats, counters())
  const start = performance.now()
  await Promise.all(
    clients.map(async ({ did, load }) => {
      if (phase === 'metadata') {
        const store = await load({})
        assert.equal(store.summary.collections.history.count, rows)
        return
      }
      if (phase.startsWith('recent')) {
        const store = await load({ collection: 'history', stream: true })
        let seen = 0
        for await (const row of store.scan({ reverse: true, limit: recent })) {
          assert.equal(row.payload, payload(did, rows - ++seen, 1))
          if (seen === recent) break
        }
        assert.equal(seen, recent)
        return
      }
      if (phase === 'scattered') {
        const store = await load({ collection: 'history', ids: [...scattered], readOnly: true })
        const items = store.state.collections[':history'].items
        for (const id of scattered)
          assert.equal(
            items[':' + id].payload,
            payload(did, Number(id), Number(id) === middle ? 2 : 1),
          )
        return
      }
      const full = phase === 'full' || phase === 'repeat'
      if (full) {
        const store = await load({ collection: 'history', readOnly: true, stream: true })
        let count = 0
        for await (const row of store.scan({ reverse: true })) {
          const index = Number(row.id)
          assert.equal(row.payload, payload(did, index, index === middle ? 2 : 1))
          count++
        }
        assert.equal(count, rows)
        return
      }
      const store = await load({ collection: 'history', ids: [String(middle)] })
      const history = store.state.collections[':history']
      const item = history.items[':' + middle]
      assert.equal(item.payload, payload(did, middle, phase === 'edit' ? 1 : 2))
      if (phase === 'edit') {
        const row = { ...item, modified: rows + 1, payload: payload(did, middle, 2) }
        await store.commit(rows + 1, new Map([[row.id, row]]))
      }
    }),
  )
  const ms = Math.round(performance.now() - start)
  assert.equal(stats.active, 0)
  if (phase === 'metadata') assert.equal(stats.chunks, 0)
  if (phase === 'recent-cold') {
    assert.ok(stats.chunks >= accounts)
    if (rows >= 1000) assert.ok(stats.chunks < totalChunks)
  }
  if (phase !== 'edit') assert.equal(stats.calls, accounts * 3 + stats.chunks)
  console.log({ phase, ...stats, ms, peakMiB: Math.ceil(process.resourceUsage().maxRSS / 1024) })
}

// Bypass the cache and check every persisted row outside measured phases.
for (const { did, verify } of clients) {
  const { state, head } = await verify()
  assert.equal(head.version, 2)
  const { items } = state.collections[':history']
  assert.equal(Object.keys(items).length, rows)
  for (let i = 0; i < rows; i++) {
    assert.equal(items[':' + i].modified, i === middle ? rows + 1 : i + 1)
    assert.equal(items[':' + i].payload, payload(did, i, i === middle ? 2 : 1))
  }
}
