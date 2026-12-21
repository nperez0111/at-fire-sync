import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, random } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { historyCollection } from '../space/fixtures.ts'
import { testStore } from '../../support/store.ts'
import { did, storage } from './fixtures.ts'

async function fixture() {
  const kid = '1700000000000-' + random().slice(0, 22)
  const client = await storage(testStore(), did, kid)
  await client.seed({
    modified: 200,
    collections: {
      ':history': historyCollection(100),
      ':tabs': {
        modified: 200,
        items: {
          ':old': { id: 'old', modified: 1, payload: 'expired', expires: 2 },
          ':new': { id: 'new', modified: 200, payload: '旧' },
        },
      },
    },
  })
  async function request(
    suffix: string,
    headers = {},
    data?: unknown,
    method = data === undefined ? 'GET' : 'POST',
  ) {
    return client.request('/storage/history' + suffix, method, data, headers)
  }
  async function startBatch(payload: string) {
    const start = await request('?batch=true', {}, [{ id: '5', payload }])
    assert.equal(start.status, 202)
    const { batch } = await start.json()
    return () => request(`?batch=${batch}&commit=true`, {}, [])
  }
  return { ...client, request, startBatch }
}

test('collection preconditions skip payloads and preserve cached diagnostics', async () => {
  const { request, stats, db, did } = await fixture()
  const tabs = { modified: 200, count: 1, bytes: 3 }
  await db.set(keys.syncStatus(did), { collections: { tabs } })
  const unchanged = await request('?full=1', { 'x-if-modified-since': '100' })
  assert.equal(unchanged.status, 304)
  assert.equal(unchanged.headers.get('x-last-modified'), '100.00')
  assert.equal(await unchanged.text(), '')
  const status = await db.get(keys.syncStatus(did))
  assert.ok(status.lastSuccess)
  assert.deepEqual(status.collections.tabs, tabs)
  const failed = await request('', { 'x-if-unmodified-since': '99' }, [{ id: '5', payload: 'no' }])
  assert.equal(failed.status, 412)
  assert.equal(failed.headers.get('x-last-modified'), '100.00')
  assert.equal(await failed.text(), '0')
  assert.equal(stats.chunks, 0)
  assert.equal(stats.writtenBytes, 0)
  const changed = await request('?limit=1', { 'x-if-modified-since': '99' })
  assert.deepEqual(await changed.json(), ['99'])
})

test('HEAD streams just enough history for count and continuation headers', async () => {
  const { request, stats } = await fixture()
  const response = await request('?sort=index&full&offset=2&limit=3', {}, undefined, 'HEAD')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-weave-records'), '3')
  assert.equal(response.headers.get('x-weave-next-offset'), '5')
  assert.equal(await response.text(), '')
  assert.ok(stats.readBytes < 128 * 1024)
})

test('stale batch commits reject a changed revision before reading the ID directory', async () => {
  const { startBatch, records, head, stats, verify } = await fixture()
  const commitBatch = await startBatch('no')
  const original = records.get(head)
  records.set(head, { ...original, prefix: random() })
  const commit = await commitBatch()
  assert.equal(commit.status, 412)
  assert.equal(stats.chunks, 0)
  assert.equal(stats.writtenBytes, 0)
  records.set(head, original)
  const retry = await commitBatch()
  assert.equal(retry.status, 200)
  const history = (await verify()).state.collections[':history']
  assert.equal(history.items[':5'].payload, 'no')
  assert.equal(Object.keys(history.items).length, 100)
})

test('failed batch cleanup preserves commit success and cannot replay the write', async () => {
  const { startBatch, db, did, verify, stats } = await fixture()
  const commitBatch = await startBatch('committed')
  const del = db.del.bind(db)
  let attempted = false
  db.del = async (key) => {
    if (!key.startsWith(keys.batchPrefix)) return del(key)
    attempted = true
    throw new Error('cleanup failed')
  }
  const commit = await commitBatch()
  assert.ok(attempted)
  assert.equal(commit.status, 200)
  const history = (await verify()).state.collections[':history']
  assert.equal(history.items[':5'].payload, 'committed')
  assert.equal(commit.headers.get('x-last-modified'), history.modified.toFixed(2))
  assert.deepEqual(await commit.json(), { success: [], failed: {}, modified: history.modified })
  assert.equal((await db.get(keys.syncStatus(did))).error, undefined)
  const written = stats.writtenBytes
  assert.equal((await commitBatch()).status, 412)
  assert.equal(stats.writtenBytes, written)
})

test('ID deletes remove only the requested records with bounded traffic', async () => {
  const { request, stats, verify } = await fixture()
  const response = await request('?ids=5,6', {}, undefined, 'DELETE')
  assert.equal(response.status, 200)
  assert.ok(stats.readBytes < 128 * 1024)
  assert.ok(stats.writtenBytes < 128 * 1024)
  const { items } = (await verify()).state.collections[':history']
  assert.equal(Object.keys(items).length, 98)
  assert.equal(items[':5'], undefined)
  assert.equal(items[':6'], undefined)
  assert.equal(items[':99'].payload, hash('99').repeat(100))
})

test('a conditional collection delete preserves other collections without downloading history', async () => {
  const { request, stats, verify } = await fixture()
  const response = await request('', { 'x-if-unmodified-since': '100' }, undefined, 'DELETE')
  assert.equal(response.status, 200)
  assert.ok(stats.readBytes < 64 * 1024)
  const { collections } = (await verify()).state
  assert.deepEqual(Object.keys(collections), [':tabs'])
})

test('ID queries honor record-level conditions without downloading all history', async () => {
  const { request, stats } = await fixture()
  const record = await request('/5', { 'x-if-modified-since': '6' })
  assert.equal(record.status, 304)
  assert.equal(record.headers.get('x-last-modified'), '6.00')
  const filtered = await request('?ids=5,6')
  assert.deepEqual(await filtered.json(), ['6', '5'])
  assert.ok(stats.readBytes < 128 * 1024)
})

test('a conditional read still reports incompatible heads in diagnostics', async () => {
  const { request, records, head, stats, db, did } = await fixture()
  records.set(head, { ...records.get(head), format: 2 })
  const response = await request('', { 'x-if-modified-since': '100' })
  assert.equal(response.status, 409)
  assert.equal((await db.get(keys.syncStatus(did))).error, 'format')
  assert.equal(stats.chunks, 0)
  assert.equal(stats.writtenBytes, 0)
})
