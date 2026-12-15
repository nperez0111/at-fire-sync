import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, random } from '../src/core/crypto.ts'
import type { Collection, Item } from '../src/space/snapshot.ts'
import { space } from './space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'

function changes(items: Collection['items'], removed: string[] = []) {
  const edits = new Map<string, Item | null>(removed.map((id) => [id, null]))
  for (const row of Object.values(items)) edits.set(row.id, row)
  return edits
}

async function fixture() {
  const kid = random()
  const client = space(did, kid)
  const items: Collection['items'] = {}
  for (let i = 0; i < 51; i++) {
    const id = String(i)
    items[':' + id] = { id, modified: i + 1, payload: hash(id).repeat(100) }
  }
  const history = { modified: 51, items }
  const state = { modified: 52, collections: { ':history': history } }
  const { added } = await client.seed(state)
  const tail = [...added].find(([, content]) =>
    Buffer.from(content, 'base64').includes(items[':50'].payload),
  )
  assert.ok(tail)
  return { ...client, tail: `chunk-${hash(kid)}-${tail[0]}`, state }
}

test('a condition can stop a load before any index or data reads', async () => {
  const { load, reads, stats } = await fixture()
  const checked: number[] = []
  for (const collection of ['history', 'absent', undefined]) {
    let revision: string | undefined
    const store = await load({
      collection,
      beforeLoad(modified, current, globalModified) {
        checked.push(modified)
        revision = current
        assert.equal(globalModified, 52)
        return false
      },
    })
    assert.equal(store.revision, revision)
    for (const col of Object.values(store.state.collections)) assert.deepEqual(col.items, {})
    await assert.rejects(store.commit(), { status: 503 })
  }
  assert.deepEqual(checked, [51, 0, 52])
  const metadata = await load({})
  assert.equal(metadata.summary.collections.history.count, 51)
  assert.deepEqual(reads, [])
  assert.equal(stats.writtenBytes, 0)
})

test('a same-timestamp revision change can reject a stale batch without any chunk reads', async () => {
  const { load, reads, verify, records, tail } = await fixture()
  const initial = await load({})
  const writer = await load({ collection: 'tabs', ids: [] })
  await writer.commit(52, new Map())
  const stale = await load({
    collection: 'history',
    ids: ['1'],
    beforeLoad: (_, revision) => revision === initial.revision,
  })
  assert.equal(stale.state.modified, initial.state.modified)
  assert.notEqual(stale.revision, initial.revision)
  await assert.rejects(stale.commit(53, new Map([['1', null]])), { status: 503 })
  const clear = await load({ collection: 'history', clear: true })
  assert.deepEqual(reads, [])
  await clear.commit(52)
  assert.ok(!records.has(tail))
  assert.deepEqual((await verify()).state.collections, { ':tabs': { modified: 52, items: {} } })
  const metadata = await load({})
  assert.deepEqual(metadata.summary.collections, {
    tabs: { modified: 52, bytes: 0, count: 0 },
  })
})

test('ID reads and deletes skip unrelated pages; read-only stores cannot publish', async () => {
  for (const readOnly of [true, false]) {
    const { load, verify, reads, tail, state, records } = await fixture()
    const store = await load({ collection: 'history', ids: ['1'], readOnly })
    const col = store.state.collections[':history']
    assert.equal(col.items[':1'].id, '1')
    assert.ok(!reads.includes(tail))
    const edits = new Map([['1', null]])
    if (readOnly) await assert.rejects(store.commit(53, edits), { status: 503 })
    else {
      await store.commit(53, edits)
      state.collections[':history'].modified = state.modified = 53
      delete state.collections[':history'].items[':1']
    }
    assert.ok(!reads.includes(tail))
    assert.ok(records.has(tail))
    assert.deepEqual((await verify()).state, state)
  }
})

test('deleting missing IDs advances only the global clock, even for inherited names', async () => {
  const { load, verify, state } = await fixture()
  const store = await load({ collection: '__proto__', ids: ['absent'] })
  await store.commit(53, new Map([['absent', null]]))
  assert.deepEqual((await verify()).state, { ...state, modified: 53 })
})

test('single-row moves and inserts keep point reads and ordered scans consistent', async () => {
  const { load, verify, state } = await fixture()
  const expected = state.collections[':history']
  for (const id of ['3', '10', '1', 'new']) {
    const store = await load({ collection: 'history', ids: [id] })
    const col = store.state.collections[':history']
    if (id !== 'new') assert.equal(col.items[':' + id].id, id)
    const modified = ++state.modified
    expected.modified = modified
    expected.items[':' + id] = { id, modified, payload: 'changed' }
    await store.commit(modified, new Map([[id, expected.items[':' + id]]]))
    assert.deepEqual((await verify()).state, state)
    const point = await load({ collection: 'history', ids: [id] })
    assert.deepEqual(point.state.collections[':history'].items, {
      [':' + id]: expected.items[':' + id],
    })
    const stream = await load({ collection: 'history', stream: true })
    const recent = []
    for await (const row of stream.scan({ newer: 51, reverse: true })) recent.push(row)
    assert.deepEqual(
      recent,
      Object.values(expected.items)
        .filter((row) => row.modified > 51)
        .sort((a, b) => b.modified - a.modified),
    )
  }
})

test(
  'shrinking rows and adding a large expiry index preserves all live records',
  { timeout: 30000 },
  async () => {
    const { seed, load, verify, records } = space(did, random())
    const items: Collection['items'] = {}
    for (let i = 0; i < 250; i++) {
      const id = String(i)
      items[':' + id] = { id, modified: 1, payload: hash(id).repeat(600) }
    }
    await seed({ modified: 1, collections: { ':history': { modified: 1, items } } })
    const oldPages = [...records].filter(
      ([, value]) => value.content && Buffer.from(value.content, 'base64').includes('"payload":'),
    )
    assert.ok(oldPages.length > 0)
    const sparse = await load({
      collection: 'history',
      ids: Object.keys(items).map((key) => key.slice(1)),
    })
    for (const row of Object.values(sparse.state.collections[':history'].items)) row.payload = 'a'
    await sparse.commit(1, changes(sparse.state.collections[':history'].items))
    assert.ok(oldPages.every(([key]) => !records.has(key)))
    const tabs: Collection['items'] = {}
    for (let i = 0; i < 12400; i++) {
      const id = String(i)
      tabs[':' + id] = { id, modified: 2, payload: 'x', expires: 1000000000 + i }
    }
    const edits = changes(tabs)
    const next = await load({ collection: 'tabs', ids: [...edits.keys()], time: 1 })
    await next.commit(2, edits)
    const saved = await verify()
    assert.ok(next.usage.manifest <= next.usage.manifestLimit)
    assert.deepEqual(saved.state.collections[':history'], sparse.state.collections[':history'])
    assert.deepEqual(saved.state.collections[':tabs'].items, tabs)
  },
)

// Distinct expirations used to exhaust the aggregate manifest budget.
for (const expired of [true, false]) {
  test(`partial updates preserve unseen ${expired ? 'expired' : 'live'} rows and count only live bytes`, async () => {
    const { seed, load, verify } = space(did, random())
    const items: Collection['items'] = {}
    for (let i = 0; i < 10000; i++) {
      const id = String(i)
      items[':' + id] = { id, modified: 1, payload: 'x', expires: 1000000000 + i }
    }
    const history: Collection = { modified: 1, items: {} }
    for (let i = 0; i < 50; i++) {
      const id = String(i)
      history.items[':' + id] = { id, modified: 1, payload: hash(id).repeat(200) }
    }
    const state = {
      modified: 1,
      collections: { ':history': history, ':old': { modified: 1, items } },
    }
    await seed(state)
    const ids = Array.from({ length: 4000 }, (_, i) => 'new' + i)
    const time = expired ? 1500000000 : 500000000
    const store = await load({ collection: 'history', ids: ['1', ...ids], time })
    const col = store.state.collections[':history']
    assert.deepEqual(Object.keys(col.items), [':1'])
    delete col.items[':1']
    for (const [i, id] of ids.entries())
      col.items[':' + id] = { id, modified: 2, payload: 'y', expires: 2000000000 + i }
    await store.commit(2, changes(col.items, ['1']))
    const saved = await verify()
    assert.deepEqual(saved.state.collections[':old'], state.collections[':old'])
    delete history.items[':1']
    assert.deepEqual(saved.state.collections[':history'], {
      modified: 2,
      items: { ...history.items, ...col.items },
    })
    const reopened = await load({ time })
    const summary = reopened.summary
    const live = expired ? 0 : 10000
    assert.deepEqual(summary.collections.old, { modified: 1, bytes: live, count: live })
    assert.equal(summary.collections.history.count, 4049)
    assert.equal(
      summary.bytes,
      live + 49 * Buffer.byteLength(history.items[':0'].payload) + ids.length,
    )
    assert.equal(reopened.usage.bytes, summary.bytes)
    assert.deepEqual(store.summary.collections.history, summary.collections.history)
  })
}
