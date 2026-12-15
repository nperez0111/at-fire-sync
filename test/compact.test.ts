import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, random } from '../src/core/crypto.ts'
import type { Collection } from '../src/space/snapshot.ts'
import { space } from './benchmark.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'

function fixture() {
  const kid = random()
  const client = space(did, kid)
  const items: Collection['items'] = {}
  for (let i = 0; i < 51; i++) {
    const id = String(i)
    items[':' + id] = { id, modified: i + 1, payload: hash(id).repeat(100) }
  }
  const history = { modified: 51, items }
  const state = { modified: 52, collections: { ':history': history } }
  const { index } = client.seed(state)
  const column = index.collections[':history']
  const tail = `chunk-${hash(kid)}-${column.pages.at(-1)!.chunks[0]}`
  return { ...client, tail, state, column }
}

test('a condition can stop a load before any directory or data reads', async () => {
  const { load, reads, stats } = fixture()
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
    assert.deepEqual(store.state.collections, {})
    assert.equal(store.summary(store.time).collections.history.count, 51)
    await assert.rejects(store.commit(), { status: 503 })
  }
  assert.deepEqual(checked, [51, 0, 52])
  assert.deepEqual(reads, [])
  assert.equal(stats.writtenBytes, 0)
})

test('a same-timestamp revision change can reject a stale batch without any chunk reads', async () => {
  const { load, reads } = fixture()
  const initial = await load({})
  const writer = await load({ collection: 'tabs' })
  writer.state.collections[':tabs'] = { modified: 52, items: {} }
  await writer.commit()
  const stale = await load({
    collection: 'history',
    ids: ['1'],
    beforeLoad: (_, revision) => revision === initial.revision,
  })
  assert.equal(stale.state.modified, initial.state.modified)
  assert.notEqual(stale.revision, initial.revision)
  await assert.rejects(stale.commit(), { status: 503 })
  const clear = await load({ collection: 'history', clear: true })
  await clear.commit()
  assert.deepEqual(reads, [])
  assert.deepEqual(clear.summary(0).collections, { tabs: { modified: 52, bytes: 0, count: 0 } })
})

test('ID reads and deletes skip the append page; read-only stores cannot publish', async () => {
  for (const readOnly of [true, false]) {
    const { load, verify, reads, tail, state } = fixture()
    const store = await load({ collection: 'history', ids: ['1'], readOnly, deleteOnly: !readOnly })
    const col = store.state.collections[':history']
    assert.equal(col.items[':1'].id, '1')
    assert.ok(!reads.includes(tail))
    delete col.items[':1']
    if (readOnly) await assert.rejects(store.commit(), { status: 503 })
    else {
      await store.commit()
      delete state.collections[':history'].items[':1']
    }
    assert.deepEqual((await verify()).state, state)
  }
})

test('single-row moves reuse the directory and an insert folds the moves into a fresh index', async () => {
  const { load, verify, column, state } = fixture()
  const expected = state.collections[':history']
  for (const id of ['3', '10', '1', 'new']) {
    const store = await load({ collection: 'history', ids: [id] })
    const col = store.state.collections[':history']
    if (id !== 'new') assert.equal(col.items[':' + id].id, id)
    const modified = ++state.modified
    expected.modified = store.state.modified = col.modified = modified
    expected.items[':' + id] = col.items[':' + id] = { id, modified, payload: 'changed' }
    await store.commit()
    const saved = await verify()
    assert.deepEqual(saved.state, state)
    const current = saved.index.collections[':history']
    if (id !== 'new') assert.deepEqual(current.directory, column.directory)
    else {
      assert.notDeepEqual(current.directory, column.directory)
      assert.equal(current.moves, undefined)
    }
  }
})

test('repacking sparse pages on quota pressure preserves all live records', async () => {
  const { seed, load, verify } = space(did, random())
  const items: Collection['items'] = {}
  for (let i = 0; i < 250; i++) {
    const id = String(i)
    items[':' + id] = { id, modified: 1, payload: hash(id).repeat(600) }
  }
  seed({ modified: 1, collections: { ':history': { modified: 1, items } } })
  // Shrink in place, retaining each singleton page and its original timestamp.
  const sparse = await load({
    collection: 'history',
    ids: Object.keys(items).map((key) => key.slice(1)),
  })
  for (const row of Object.values(sparse.state.collections[':history'].items)) row.payload = 'a'
  await sparse.commit()
  const next = await load({ collection: 'tabs', time: 1 })
  const tabs: Collection['items'] = {}
  for (let i = 0; i < 12400; i++) {
    const id = String(i)
    tabs[':' + id] = { id, modified: 2, payload: 'x', expires: 1000000000 + i }
  }
  next.state.modified = 2
  next.state.collections[':tabs'] = { modified: 2, items: tabs }
  await next.commit()
  const saved = await verify()
  assert.equal(saved.index.collections[':history'].pages.length, 1)
  assert.deepEqual(saved.state.collections[':history'], sparse.state.collections[':history'])
  assert.deepEqual(saved.state.collections[':tabs'].items, tabs)
})

// Distinct expirations fill the expanded index well before the payload cap.
// Neither the original nor the new set alone exceeds the index limit.
for (const expired of [true, false]) {
  test(`quota retry ${expired ? 'reclaims unseen expired rows' : 'preserves a full live revision'}`, async () => {
    const { seed, load, verify, stats, records } = space(did, random())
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
    seed(state)
    const before = new Map(records)
    const ids = Array.from({ length: 4000 }, (_, i) => 'new' + i)
    const time = expired ? 1500000000 : 500000000
    const store = await load({ collection: 'history', ids: ['1', ...ids], time })
    const col = store.state.collections[':history']
    assert.ok(Object.keys(col.items).length < 50)
    col.modified = store.state.modified = 2
    delete col.items[':1']
    for (const [i, id] of ids.entries())
      col.items[':' + id] = { id, modified: 2, payload: 'y', expires: 2000000000 + i }
    if (!expired) {
      await assert.rejects(store.commit(), { status: 413 })
      assert.equal(stats.writtenBytes, 0)
      assert.deepEqual(records, before)
      return
    }
    await store.commit()
    const saved = await verify()
    assert.deepEqual(saved.state.collections[':old'], { modified: 1, items: {} })
    delete history.items[':1']
    assert.deepEqual(saved.state.collections[':history'], {
      modified: 2,
      items: { ...history.items, ...col.items },
    })
    assert.equal(store.summary(time).collections.history.count, 4049)
    assert.equal(store.usage.bytes, saved.bytes)
  })
}
