import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, random } from '../src/core/crypto.ts'
import type { Snapshot } from '../src/space/snapshot.ts'
import { space } from './benchmark.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
function fixture() {
  const kid = random()
  const client = space(did, kid)
  const items = Object.fromEntries(
    Array.from({ length: 240 }, (_, i) => {
      const id = String(240 - i).padStart(3, '0')
      const modified = Number(id)
      return [
        ':' + id,
        {
          id,
          modified,
          payload: hash(id).repeat(100),
          ...(modified > 225 ? { expires: 500 } : {}),
        },
      ]
    }),
  )
  const state: Snapshot = {
    modified: 240,
    collections: {
      ':history': { modified: 240, items },
      ':tabs': {
        modified: 1,
        items: { ':a': { id: 'a', modified: 1, payload: '旧', expires: 600 } },
      },
    },
  }
  const { index, bytes } = client.seed(state)
  const keys = (name: string) =>
    index.collections[':' + name].pages.flatMap((page) =>
      page.chunks.map((ref) => `chunk-${hash(kid)}-${ref}`),
    )
  return { ...client, state, bytes, history: keys('history'), tabs: keys('tabs') }
}

test('cold metadata has global usage, exact expiry and UTF-8 totals without payload reads', async () => {
  const { load, reads, bytes, stats } = fixture()
  const store = await load({})
  assert.deepEqual(store.state, { modified: 240, collections: {} })
  assert.equal(store.usage.bytes, bytes)
  assert.equal(store.summary(499.99).bytes, 240 * 4300 + 3)
  assert.deepEqual(store.summary(500), {
    bytes: 225 * 4300 + 3,
    collections: {
      history: { modified: 240, count: 225, bytes: 225 * 4300 },
      tabs: { modified: 1, count: 1, bytes: 3 },
    },
  })
  assert.equal(store.summary(600).collections.tabs.count, 0)
  await assert.rejects(store.commit(), { status: 503 })
  assert.deepEqual(reads, [])
  assert.equal(stats.writtenBytes, 0)
})

test('cold small edits read only the target and preserve every unrelated page and TTL', async () => {
  const { load, reads, state, history, tabs, records, verify, stats } = fixture()
  const store = await load({ collection: 'tabs' })
  assert.deepEqual(Object.keys(store.state.collections), [':tabs'])
  const col = store.state.collections[':tabs']
  col.items[':a'].payload = 'edited'
  store.state.modified = col.modified = col.items[':a'].modified = 241
  await store.commit()
  assert.deepEqual(reads, tabs)
  assert.ok(history.every((key) => records.has(key)))
  assert.ok(tabs.every((key) => !records.has(key)))
  assert.ok(stats.writtenBytes > 0 && stats.writtenBytes < 64000)
  assert.equal(store.summary(500).bytes, 225 * 4300 + 6)
  assert.equal(store.summary(600).bytes, 225 * 4300)
  const saved = await verify()
  assert.deepEqual(saved.state.collections[':history'], state.collections[':history'])
  assert.deepEqual(saved.state.collections[':tabs'], col)
  assert.equal(saved.bytes, store.usage.bytes)
})

test('recent reads skip old history, refill past expired rows and reuse warm pages', async () => {
  const { load, reads, history, stats } = fixture()
  const selection = { collection: 'history', time: 500, limit: 6 }
  const store = await load(selection)
  const rows = Object.values(store.state.collections[':history'].items)
  const ids = rows
    .filter((r) => !r.expires || r.expires > 500)
    .map((r) => r.id)
    .sort()
    .reverse()
  assert.deepEqual(ids.slice(0, 6), ['225', '224', '223', '222', '221', '220'])
  assert.ok(reads.length > 0 && reads.length < history.length / 2)
  assert.ok(reads.every((key) => history.includes(key)))
  await assert.rejects(store.commit(), { status: 503 })
  assert.equal(stats.writtenBytes, 0)
  reads.length = 0
  assert.deepEqual((await load(selection)).state, store.state)
  assert.deepEqual(reads, [])
})

test('exclusive history bounds do not charge a partially matching page toward the limit', async () => {
  const { load, reads, history } = fixture()
  const store = await load({ collection: 'history', newer: 100, older: 124, limit: 8 })
  const ids = Object.values(store.state.collections[':history'].items)
    .filter((r) => r.modified > 100 && r.modified < 124)
    .map((r) => r.id)
    .sort()
    .reverse()
  assert.deepEqual(ids.slice(0, 8), ['123', '122', '121', '120', '119', '118', '117', '116'])
  assert.ok(reads.length < history.length / 2)
  assert.ok(reads.every((key) => history.includes(key)))
  reads.length = 0
  await load({ collection: 'history', newer: 240 })
  assert.deepEqual(reads, [])
})

test('moving one history row to newest reads and rewrites only local pages', async () => {
  const { load, verify, history, records, state, reads, tabs } = fixture()
  const store = await load({ collection: 'history', ids: ['113'] })
  const col = store.state.collections[':history']
  const row = col.items[':113']
  store.state.modified = col.modified = row.modified = 241
  row.payload = 'changed'
  await store.commit()
  assert.ok(reads.length > 0 && reads.length < history.length / 2)
  assert.ok(reads.every((key) => !tabs.includes(key)))
  const retired = history.filter((key) => !records.has(key))
  assert.ok(retired.length >= 1 && retired.length <= 3)
  const saved = await verify()
  const expected = state.collections[':history']
  expected.modified = 241
  expected.items[':113'] = row
  assert.deepEqual(saved.state.collections[':history'], expected)
  assert.deepEqual(saved.state.collections[':tabs'], state.collections[':tabs'])
  const reopened = await load({ collection: 'history', ids: ['113'] })
  assert.deepEqual(reopened.state.collections[':history'].items[':113'], row)
})

test('wipe retires every page without reading them', async () => {
  const { load, verify, history, tabs, records, reads } = fixture()
  const store = await load({ clear: true })
  store.state.modified = 241
  await store.commit()
  assert.deepEqual(reads, [])
  assert.ok([...history, ...tabs].every((key) => !records.has(key)))
  assert.ok([...records.keys()].every((key) => !key.startsWith('chunk-')))
  assert.deepEqual((await verify()).state, { modified: 241, collections: {} })
})

test('equal timestamps across pages keep newest ID order and selective deletes preserve neighbors', async () => {
  const { load, verify, seed, reads } = space(did, random())
  const items = Object.fromEntries(
    Array.from({ length: 180 }, (_, i) => {
      const id = String(180 - i).padStart(3, '0')
      return [':' + id, { id, modified: 1, payload: hash(id).repeat(100) }]
    }),
  )
  const { added } = seed({ modified: 1, collections: { ':history': { modified: 1, items } } })
  const recent = await load({ collection: 'history', limit: 12 })
  const keys = Object.keys(recent.state.collections[':history'].items).sort()
  assert.deepEqual(keys.slice(-12), Object.keys(items).sort().slice(-12))
  const remove = await load({ collection: 'history', ids: ['005', '092'] })
  const history = remove.state.collections[':history']
  for (const id of [':005', ':092']) {
    assert.deepEqual(history.items[id], items[id])
    delete history.items[id]
    delete items[id]
  }
  remove.state.modified = history.modified = 2
  await remove.commit()
  assert.ok(reads.length < added.size / 2)
  assert.deepEqual((await verify()).state.collections[':history'].items, items)
})

test('multi-batch publication fits PDS JSON and operation limits including the head and deletes', async () => {
  const { load, verify, records, head } = space(did, random())
  const store = await load()
  const items = Object.fromEntries(
    Array.from({ length: 220 }, (_, i) => {
      const id = String(i)
      return [':' + id, { id, modified: 1, payload: hash(id).repeat(1100) }]
    }),
  )
  items[':large'] = { id: 'large', modified: 1, payload: 'é'.repeat(131072) }
  store.state.modified = 1
  store.state.collections[':history'] = { modified: 1, items }
  await store.commit()
  assert.ok(records.size > 200)
  assert.equal(records.get(head).format, 3)
  assert.deepEqual((await verify()).state, store.state)
  const wipe = await load({ clear: true })
  wipe.state.modified = 2
  await wipe.commit()
  assert.ok([...records.keys()].every((key) => key.startsWith(head)))
})
