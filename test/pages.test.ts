import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, random } from '../src/core/crypto.ts'
import type { Item, Snapshot } from '../src/space/snapshot.ts'
import { space } from './benchmark.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
async function takeIds(rows: AsyncIterable<Item>, limit: number) {
  const ids = []
  for await (const row of rows) {
    ids.push(row.id)
    if (ids.length === limit) break
  }
  return ids
}

async function fixture() {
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
  const { added } = await client.seed(state)
  // These rows fit in single-chunk pages. Separate payload reads from tree traversal.
  const history: string[] = []
  const tabs: string[] = []
  for (const [ref, content] of added) {
    const raw = Buffer.from(content, 'base64').toString()
    if (raw.includes('"payload"')) {
      const pages = raw.includes('旧') ? tabs : history
      pages.push(`chunk-${hash(kid)}-${ref}`)
    }
  }
  assert.ok(history.length > 1 && tabs.length > 0)
  async function counts(time: number) {
    const store = await client.load({ info: 'collection_counts', time })
    return store.summary(time)
  }
  return { ...client, state, history, tabs, counts }
}

test('cold metadata has global usage, exact expiry and UTF-8 totals without payload reads', async () => {
  const { load, reads, stats, history, tabs, counts } = await fixture()
  const store = await load({ info: 'collection_counts', time: 499.99 })
  assert.equal(store.state.modified, 240)
  for (const col of Object.values(store.state.collections)) assert.deepEqual(col.items, {})
  assert.equal(store.usage.bytes, 240 * 4300 + 3)
  assert.equal(store.summary(499.99).bytes, 240 * 4300 + 3)
  assert.deepEqual(await counts(500), {
    bytes: 225 * 4300 + 3,
    collections: {
      history: { modified: 240, count: 225, bytes: 225 * 4300 },
      tabs: { modified: 1, count: 1, bytes: 3 },
    },
  })
  assert.equal((await counts(600)).collections.tabs.count, 0)
  await assert.rejects(store.commit(), { status: 503 })
  assert.ok([...history, ...tabs].every((key) => !reads.includes(key)))
  assert.equal(stats.writtenBytes, 0)
})

test('cold small edits read only the target and preserve every unrelated page and TTL', async () => {
  const { load, reads, state, history, tabs, records, verify, stats, counts } = await fixture()
  const store = await load({ collection: 'tabs', ids: ['a'], time: 500 })
  const col = store.state.collections[':tabs']
  col.items[':a'].payload = 'edited'
  store.state.modified = col.modified = col.items[':a'].modified = 241
  await store.commit()
  assert.ok(tabs.every((key) => reads.includes(key)))
  assert.ok(history.every((key) => !reads.includes(key)))
  assert.ok(history.every((key) => records.has(key)))
  assert.ok(tabs.every((key) => !records.has(key)))
  assert.ok(stats.writtenBytes > 0 && stats.writtenBytes < 64000)
  assert.equal(store.summary(500).collections.tabs.bytes, 6)
  assert.equal((await counts(500)).bytes, 225 * 4300 + 6)
  assert.equal((await counts(600)).bytes, 225 * 4300)
  const saved = await verify()
  assert.deepEqual(saved.state.collections[':history'], state.collections[':history'])
  assert.deepEqual(saved.state.collections[':tabs'], col)
  assert.equal(saved.state.collections[':tabs'].items[':a'].expires, 600)
})

test('recent reads skip old history, refill past expired rows and reuse warm pages', async () => {
  const { load, reads, history, stats, tabs } = await fixture()
  const selection = { collection: 'history', time: 500, stream: true, readOnly: true }
  const store = await load(selection)
  const ids = await takeIds(store.scan({ reverse: true, limit: 6 }), 6)
  assert.deepEqual(ids, ['225', '224', '223', '222', '221', '220'])
  const pages = reads.filter((key) => history.includes(key))
  assert.ok(pages.length > 0 && pages.length < history.length / 2)
  assert.ok(tabs.every((key) => !reads.includes(key)))
  await assert.rejects(store.commit(), { status: 503 })
  assert.equal(stats.writtenBytes, 0)
  reads.length = 0
  assert.deepEqual(await takeIds((await load(selection)).scan({ reverse: true, limit: 6 }), 6), ids)
  assert.deepEqual(reads, [])
})

test('exclusive history bounds do not charge a partially matching page toward the limit', async () => {
  const { load, reads, history, tabs } = await fixture()
  const store = await load({ collection: 'history', stream: true, time: 240 })
  const bounds = { newer: 100, older: 124 }
  const ids = await takeIds(store.scan({ ...bounds, reverse: true, limit: 8 }), 8)
  assert.deepEqual(ids, ['123', '122', '121', '120', '119', '118', '117', '116'])
  assert.deepEqual(await takeIds(store.scan(bounds), 3), ['101', '102', '103'])
  assert.ok(reads.filter((key) => history.includes(key)).length < history.length / 2)
  assert.ok(tabs.every((key) => !reads.includes(key)))
  reads.length = 0
  assert.deepEqual(await takeIds(store.scan({ newer: 240 }), 1), [])
  assert.ok(history.every((key) => !reads.includes(key)))
})

test('moving one history row to newest reads and rewrites only local pages', async () => {
  const { load, verify, history, records, state, reads, tabs } = await fixture()
  const store = await load({ collection: 'history', ids: ['113'], time: 241 })
  const col = store.state.collections[':history']
  const row = col.items[':113']
  store.state.modified = col.modified = row.modified = 241
  row.payload = 'changed'
  await store.commit()
  const pages = reads.filter((key) => history.includes(key))
  assert.ok(pages.length > 0 && pages.length < history.length / 2)
  assert.ok(reads.every((key) => !tabs.includes(key)))
  const retired = history.filter((key) => !records.has(key))
  assert.ok(retired.length >= 1 && retired.length < history.length / 2)
  const saved = await verify()
  const expected = state.collections[':history']
  expected.modified = 241
  expected.items[':113'] = row
  assert.deepEqual(saved.state.collections[':history'], expected)
  assert.deepEqual(saved.state.collections[':tabs'], state.collections[':tabs'])
  const reopened = await load({ collection: 'history', ids: ['113'] })
  assert.deepEqual(reopened.state.collections[':history'].items[':113'], row)
})

test('wipe retires every chunk without reading payloads', async () => {
  const { load, verify, history, tabs, records, reads } = await fixture()
  const store = await load({ clear: true })
  store.state.modified = 241
  await store.commit()
  assert.ok([...history, ...tabs].every((key) => !reads.includes(key)))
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
  const { added } = await seed({ modified: 1, collections: { ':history': { modified: 1, items } } })
  const recent = await load({ collection: 'history', stream: true })
  const ids = await takeIds(recent.scan({ reverse: true, limit: 12 }), 12)
  assert.deepEqual(
    ids,
    Object.values(items)
      .slice(0, 12)
      .map((row) => row.id),
  )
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
  assert.deepEqual(
    new Set(records.keys()),
    new Set([head, `${head}-1`, `guard-${head.slice(5)}-${records.get(head).prefix}`]),
  )
})
