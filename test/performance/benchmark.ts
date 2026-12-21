// Deterministic opaque records. Measures JSON bodies, not HTTP/TLS overhead.
import assert from 'node:assert/strict'
import { hash } from '../../src/core/crypto.ts'
import type { Snapshot } from '../../src/space/snapshot.ts'
import { counters, space } from '../support/space.ts'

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
      assert.equal(store.summary.collections.history.count, 3400)
      assert.equal(stats.chunks, 0)
    } else if (phase.startsWith('recent')) {
      const store = await client.load({
        collection: 'history',
        stream: true,
      })
      let seen = 0
      for await (const row of store.scan({ reverse: true, limit: 101 })) {
        assert.equal(row.modified, 3400 - seen)
        if (++seen === 101) break
      }
      assert.equal(seen, 101)
      if (phase === 'recent-warm') assert.equal(stats.chunks, 0)
      else assert.ok(stats.chunks > 0)
    } else {
      const store = await client.load({ collection: 'bookmarks', ids: ['bookmarks250'] })
      const bookmarks = store.state.collections[':bookmarks']
      const item = bookmarks.items[':bookmarks250']
      if (phase === 'edit') {
        const row = { ...item, modified: 3401, payload: hash('edited').repeat(20) }
        await store.commit(3401, new Map([[row.id, row]]))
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
