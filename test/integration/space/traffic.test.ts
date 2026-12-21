import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, random } from '../../../src/core/crypto.ts'
import { verifySnapshot } from '../../../src/space/manifest.ts'
import type { Collection, Item, Selection } from '../../../src/space/snapshot.ts'
import { counters, space } from '../../support/space.ts'

function collection(name: string, count: number): Collection {
  const items: Collection['items'] = {}
  for (let i = 1; i <= count; i++) {
    const id = name + i
    items[':' + id] = { id, modified: i, payload: hash(id).repeat(17) }
  }
  return { modified: count, items }
}

async function fixture() {
  const stats = counters()
  const client = space('did:plc:abcdefghijklmnopqrstuvwx', random(), stats, 1)
  const history = collection('history', 6000)
  const bookmarks = collection('bookmarks', 1000)
  const expected = { modified: 6000, collections: { ':history': history, ':bookmarks': bookmarks } }
  await client.seed(expected)
  const checks = new Set<string>()
  const load = (selection: Selection) =>
    client.load(selection, (op, args, missing, signal) => {
      if (op === 'getSpace') checks.add('policy')
      if (op === 'getRecord' && (args.rkey === 'generation' || args.rkey === client.head))
        checks.add(args.rkey)
      return client.call(op, args, missing, signal)
    })

  function budget(phase: string, chunks: number, readBytes: number, writtenBytes = 0) {
    const message = `${phase}: ${JSON.stringify(stats)}`
    assert.equal(stats.active, 0, message)
    assert.deepEqual(checks, new Set(['policy', 'generation', client.head]), message)
    assert.ok(stats.calls <= checks.size + stats.chunks + stats.writes, message)
    checks.clear()
    assert.equal(stats.writes, writtenBytes ? 1 : 0, message)
    assert.ok(stats.chunks <= chunks && stats.readBytes <= readBytes, message)
    assert.ok(stats.writtenBytes <= writtenBytes, message)
    Object.assign(stats, counters())
  }

  async function verify(edits: number) {
    const head = client.records.get(client.head)
    assert.equal(head.version, 1 + edits)
    const prefix = `chunk-${client.head.slice(5)}-`
    const { state, refs } = await verifySnapshot(head, async (id) =>
      client.records.get(prefix + id),
    )
    assert.deepEqual(state, expected)
    const stored = [...client.records.keys()].filter((key) => key.startsWith('chunk-'))
    assert.deepEqual(new Set(stored), new Set([...refs].map((id) => prefix + id)))
  }
  return { load, stats, history, bookmarks, expected, budget, verify }
}

test('mixed Sync traffic stays page-local and repeated reads hit cache', async () => {
  const { load, stats, history, bookmarks, expected, budget, verify } = await fixture()
  const { summary } = await load({})
  assert.equal(summary.collections.history.count, 6000)
  assert.equal(summary.collections.bookmarks.count, 1000)
  assert.equal(summary.bytes, 7000 * 731)
  assert.ok(stats.peakCalls > 1 && stats.peakCalls <= 3)
  budget('metadata', 0, 4000)

  for (const cold of [true, false]) {
    const store = await load({ collection: 'history', stream: true })
    let seen = 0
    for await (const row of store.scan({ reverse: true, limit: 101 })) {
      assert.deepEqual(row, history.items[':history' + (6000 - seen)])
      if (++seen === 101) break
    }
    assert.equal(seen, 101)
    if (cold) assert.ok(stats.chunks > 0)
    budget(cold ? 'recent cold' : 'recent warm', cold ? 6 : 0, cold ? 220000 : 4000)
  }

  // The recent history scan cannot have warmed any bookmark pages.
  const id = 'bookmarks500'
  const selection = { collection: 'bookmarks', ids: [id] }
  const edit = await load(selection)
  assert.ok(stats.chunks > 0)
  assert.deepEqual(edit.state.collections[':bookmarks'].items[':' + id], bookmarks.items[':' + id])
  const modified = ++expected.modified
  const row = { id, modified, payload: hash('edited').repeat(17) }
  await edit.commit(modified, new Map([[id, row]]))
  bookmarks.modified = modified
  bookmarks.items[':' + id] = row
  budget('cold edit', 6, 180000, 180000)
  const reopened = await load(selection)
  assert.deepEqual(reopened.state.collections[':bookmarks'].items[':' + id], row)
  budget('reopen', 0, 4000)

  const ids = Array.from({ length: 24 }, (_, i) => 'history' + (125 + i * 250))
  const scattered = await load({ collection: 'history', ids, readOnly: true })
  const items = scattered.state.collections[':history'].items
  for (const id of ids) assert.deepEqual(items[':' + id], history.items[':' + id])
  assert.ok(stats.peakCalls > 3 && stats.peakCalls <= 6)
  budget('scattered', 34, 1800000)
  await verify(1)
})

test('repeated history churn publishes once per batch and retires obsolete chunks', async () => {
  const { load, history, expected, budget, verify } = await fixture()
  for (let i = 0; i < 16; i++) {
    const modified = ++expected.modified
    const update = 'history' + (100 + 350 * i)
    const remove = 'history' + (101 + 350 * i)
    const insert = 'visit' + i
    const edits = new Map<string, Item | null>([
      [update, { id: update, modified, payload: hash(update + modified).repeat(17) }],
      [remove, null],
      [insert, { id: insert, modified, payload: hash(insert).repeat(17) }],
    ])
    const store = await load({ collection: 'history', ids: [...edits.keys()] })
    await store.commit(modified, edits)
    if (i === 0) budget('cold churn', 8, 260000, 280000)
    else budget(`churn ${i}`, 3, 150000, 280000)
    history.modified = modified
    for (const [id, row] of edits) {
      if (row) history.items[':' + id] = row
      else delete history.items[':' + id]
    }
  }
  await verify(16)
})
