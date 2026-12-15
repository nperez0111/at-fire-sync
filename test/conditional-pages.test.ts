import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, mac, random } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { Store } from '../src/core/store.ts'
import { now } from '../src/core/time.ts'
import { testApp, testDevice } from './app.ts'
import { space } from './benchmark.ts'

async function fixture() {
  const db = new Store(':memory:')
  const origin = 'https://storage.example.org'
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const kid = '1700000000000-' + random().slice(0, 22)
  const issue = await testDevice(db, origin, did, kid)
  const pds = space(did, kid)
  const app = testApp(db, origin, { getRemote: async () => pds.call })
  const items = Object.fromEntries(
    Array.from({ length: 100 }, (_, i) => {
      const id = String(i)
      return [':' + id, { id, modified: i + 1, payload: hash(id).repeat(100) }]
    }),
  )
  const { index, bytes } = pds.seed({
    modified: 200,
    collections: {
      ':history': { modified: 100, items },
      ':tabs': {
        modified: 200,
        items: {
          ':old': { id: 'old', modified: 1, payload: 'expired', expires: 2 },
          ':new': { id: 'new', modified: 200, payload: '旧' },
        },
      },
    },
  })
  const pages = index.collections[':history'].pages
  const tail = pages.at(-1)!.chunks.map((ref) => `chunk-${hash(kid)}-${ref}`)
  async function request(
    suffix: string,
    headers = {},
    data?: unknown,
    method = data === undefined ? 'GET' : 'POST',
  ) {
    const token = await issue()
    const path = `/1.5/${token.uid}/storage/history${suffix}`
    const nonce = random()
    const ts = now()
    const signature = mac(
      token.key,
      `hawk.1.header\n${ts}\n${nonce}\n${method}\n${path}\nstorage.example.org\n443\n\n\n`,
    )
    const authorization = `Hawk id="${token.id}", ts="${ts}", nonce="${nonce}", mac="${signature}"`
    return app.request(path, {
      method,
      headers: { authorization, ...headers },
      body: JSON.stringify(data),
    })
  }
  return { ...pds, request, tail, bytes, db }
}

test('collection preconditions use the head alone and preserve global diagnostics', async () => {
  const { request, stats, db, did, bytes } = await fixture()
  try {
    const unchanged = await request('?full=1', { 'x-if-modified-since': '100' })
    assert.equal(unchanged.status, 304)
    assert.equal(unchanged.headers.get('x-last-modified'), '100.00')
    assert.equal(await unchanged.text(), '')
    const status = await db.get(keys.syncStatus(did))
    assert.equal(status.usage.bytes, bytes)
    assert.equal(status.bytes, 430003)
    assert.deepEqual(status.collections, {
      history: { modified: 100, count: 100, bytes: 430000 },
      tabs: { modified: 200, count: 1, bytes: 3 },
    })
    const failed = await request('', { 'x-if-unmodified-since': '99' }, [
      { id: '5', payload: 'no' },
    ])
    assert.equal(failed.status, 412)
    assert.equal(failed.headers.get('x-last-modified'), '100.00')
    assert.equal(await failed.text(), '0')
    assert.equal(stats.chunks, 0)
    assert.equal(stats.writtenBytes, 0)
    const changed = await request('?limit=1', { 'x-if-modified-since': '99' })
    assert.deepEqual(await changed.json(), ['99'])
  } finally {
    await db.close()
  }
})

test('stale batch commits reject a changed revision before reading the ID directory', async () => {
  const { request, records, head, stats, db, verify } = await fixture()
  try {
    const start = await request('?batch=true', {}, [{ id: '5', payload: 'no' }])
    assert.equal(start.status, 202)
    const { batch } = await start.json()
    const original = records.get(head)
    records.set(head, { ...original, prefix: random() })
    const commit = await request(`?batch=${batch}&commit=true`, {}, [])
    assert.equal(commit.status, 412)
    assert.equal(stats.chunks, 0)
    assert.equal(stats.writtenBytes, 0)
    records.set(head, original)
    const retry = await request(`?batch=${batch}&commit=true`, {}, [])
    assert.equal(retry.status, 200)
    const history = (await verify()).state.collections[':history']
    assert.equal(history.items[':5'].payload, 'no')
    assert.equal(Object.keys(history.items).length, 100)
  } finally {
    await db.close()
  }
})

test('failed batch cleanup preserves commit success and cannot replay the write', async () => {
  const { request, db, did, verify, stats } = await fixture()
  try {
    const start = await request('?batch=true', {}, [{ id: '5', payload: 'committed' }])
    assert.equal(start.status, 202)
    const { batch } = await start.json()
    const del = db.del.bind(db)
    let attempted = false
    db.del = async (key) => {
      if (!key.startsWith(keys.batch(hash(did), ''))) return del(key)
      attempted = true
      throw new Error('cleanup failed')
    }
    const path = `?batch=${batch}&commit=true`
    const commit = await request(path, {}, [])
    assert.ok(attempted)
    assert.equal(commit.status, 200)
    const history = (await verify()).state.collections[':history']
    assert.equal(history.items[':5'].payload, 'committed')
    assert.equal(commit.headers.get('x-last-modified'), history.modified.toFixed(2))
    assert.deepEqual(await commit.json(), { success: [], failed: {}, modified: history.modified })
    assert.equal((await db.get(keys.syncStatus(did))).error, undefined)
    const written = stats.writtenBytes
    assert.equal((await request(path, {}, [])).status, 412)
    assert.equal(stats.writtenBytes, written)
  } finally {
    await db.close()
  }
})

test('ID deletes preserve an untouched append page without loading it', async () => {
  const { request, reads, tail, db, verify } = await fixture()
  try {
    const response = await request('?ids=5,6', {}, undefined, 'DELETE')
    assert.equal(response.status, 200)
    assert.ok(tail.every((key) => !reads.includes(key)))
    const { items } = (await verify()).state.collections[':history']
    assert.equal(Object.keys(items).length, 98)
    assert.equal(items[':5'], undefined)
    assert.equal(items[':6'], undefined)
    assert.equal(items[':99'].payload, hash('99').repeat(100))
  } finally {
    await db.close()
  }
})

test('collection deletes check the timestamp and retire pages without reading them', async () => {
  const { request, stats, db, verify } = await fixture()
  try {
    const response = await request('', { 'x-if-unmodified-since': '100' }, undefined, 'DELETE')
    assert.equal(response.status, 200)
    assert.equal(stats.chunks, 0)
    const { collections } = (await verify()).state
    assert.deepEqual(Object.keys(collections), [':tabs'])
  } finally {
    await db.close()
  }
})

test('read-only ID queries skip the append page and honor record-level conditions', async () => {
  const { request, reads, tail, db } = await fixture()
  try {
    const record = await request('/5', { 'x-if-modified-since': '6' })
    assert.equal(record.status, 304)
    assert.equal(record.headers.get('x-last-modified'), '6.00')
    const filtered = await request('?ids=5,6')
    assert.deepEqual(await filtered.json(), ['6', '5'])
    assert.ok(reads.length > 0)
    assert.ok(tail.every((key) => !reads.includes(key)))
  } finally {
    await db.close()
  }
})

test('a conditional read still reports incompatible heads in diagnostics', async () => {
  const { request, records, head, stats, db, did } = await fixture()
  try {
    records.set(head, { ...records.get(head), format: 2 })
    const response = await request('', { 'x-if-modified-since': '100' })
    assert.equal(response.status, 409)
    assert.equal((await db.get(keys.syncStatus(did))).error, 'format')
    assert.equal(stats.chunks, 0)
    assert.equal(stats.writtenBytes, 0)
  } finally {
    await db.close()
  }
})
