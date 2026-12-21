import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, random } from '../../../src/core/crypto.ts'
import type { Item, Snapshot } from '../../../src/space/snapshot.ts'
import { space } from '../../support/space.ts'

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
  const client = space(did, random())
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
  await client.seed(state)
  async function counts(time: number) {
    const store = await client.load({ info: 'collection_counts', time })
    return store.summary
  }
  return { ...client, state, counts }
}

test('cold metadata has global usage, exact expiry and UTF-8 totals without payload reads', async () => {
  const { load, stats, counts } = await fixture()
  const store = await load({ info: 'collection_counts', time: 499.99 })
  assert.equal(store.state.modified, 240)
  for (const col of Object.values(store.state.collections)) assert.deepEqual(col.items, {})
  assert.equal(store.usage.bytes, 240 * 4300 + 3)
  assert.equal(store.summary.bytes, 240 * 4300 + 3)
  assert.deepEqual(await counts(500), {
    bytes: 225 * 4300 + 3,
    collections: {
      history: { modified: 240, count: 225, bytes: 225 * 4300 },
      tabs: { modified: 1, count: 1, bytes: 3 },
    },
  })
  assert.equal((await counts(600)).collections.tabs.count, 0)
  await assert.rejects(store.commit(), { status: 503 })
  assert.equal(stats.chunks, 0)
  assert.equal(stats.writtenBytes, 0)
})

test('a small edit preserves unrelated history and the original expiration', async () => {
  const { load, state, verify, stats, counts } = await fixture()
  const store = await load({ collection: 'tabs', ids: ['a'], time: 500 })
  const col = store.state.collections[':tabs']
  col.items[':a'].payload = 'edited'
  col.modified = col.items[':a'].modified = 241
  await store.commit(241, new Map([['a', col.items[':a']]]))
  assert.ok(stats.readBytes < 64 * 1024)
  assert.ok(stats.writtenBytes < 64 * 1024)
  assert.equal(store.summary.collections.tabs.bytes, 6)
  assert.equal((await counts(500)).bytes, 225 * 4300 + 6)
  assert.equal((await counts(600)).bytes, 225 * 4300)
  const saved = await verify()
  assert.deepEqual(saved.state.collections[':history'], state.collections[':history'])
  assert.deepEqual(saved.state.collections[':tabs'], col)
  assert.equal(saved.state.collections[':tabs'].items[':a'].expires, 600)
})

test('recent reads skip old history, refill past expired rows and reuse warm pages', async () => {
  const { load, reads, stats } = await fixture()
  const selection = { collection: 'history', time: 500, stream: true, readOnly: true }
  const store = await load(selection)
  const ids = await takeIds(store.scan({ reverse: true, limit: 6 }), 6)
  assert.deepEqual(ids, ['225', '224', '223', '222', '221', '220'])
  assert.ok(stats.readBytes < 256 * 1024)
  await assert.rejects(store.commit(), { status: 503 })
  assert.equal(stats.writtenBytes, 0)
  reads.length = 0
  assert.deepEqual(await takeIds((await load(selection)).scan({ reverse: true, limit: 6 }), 6), ids)
  assert.deepEqual(reads, [])
})

test('exclusive history bounds do not charge a partially matching page toward the limit', async () => {
  const { load, stats } = await fixture()
  const store = await load({ collection: 'history', stream: true, time: 240 })
  const bounds = { newer: 100, older: 124 }
  const ids = await takeIds(store.scan({ ...bounds, reverse: true, limit: 8 }), 8)
  assert.deepEqual(ids, ['123', '122', '121', '120', '119', '118', '117', '116'])
  assert.deepEqual(await takeIds(store.scan(bounds), 3), ['101', '102', '103'])
  assert.ok(stats.readBytes < 256 * 1024)
  const reads = stats.chunks
  assert.deepEqual(await takeIds(store.scan({ newer: 240 }), 1), [])
  assert.equal(stats.chunks, reads)
})

test('moving one history row to newest reads and rewrites only local pages', async () => {
  const { load, verify, state, stats } = await fixture()
  const store = await load({ collection: 'history', ids: ['113'], time: 241 })
  const col = store.state.collections[':history']
  const row = col.items[':113']
  row.modified = 241
  row.payload = 'changed'
  await store.commit(241, new Map([['113', row]]))
  assert.ok(stats.readBytes < 256 * 1024)
  assert.ok(stats.writtenBytes < 256 * 1024)
  const saved = await verify()
  const expected = state.collections[':history']
  expected.modified = 241
  expected.items[':113'] = row
  assert.deepEqual(saved.state.collections[':history'], expected)
  assert.deepEqual(saved.state.collections[':tabs'], state.collections[':tabs'])
  const reopened = await load({ collection: 'history', ids: ['113'] })
  assert.deepEqual(reopened.state.collections[':history'].items[':113'], row)
})

test('wipe retires every chunk without downloading history', async () => {
  const { load, verify, stats, records } = await fixture()
  const store = await load({ clear: true })
  await store.commit(241)
  assert.ok(stats.readBytes < 64 * 1024)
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
    delete items[id]
  }
  await remove.commit(
    2,
    new Map([
      ['005', null],
      ['092', null],
    ]),
  )
  assert.ok(reads.length < added.size / 2)
  assert.deepEqual((await verify()).state.collections[':history'].items, items)
})
