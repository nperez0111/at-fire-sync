import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  sealed,
  type ConditionalBatch,
  type LocalCrypto,
  type Snapshot,
  type WriteResult,
} from '../packages/client/types.ts'
import { bookmarkWrites } from '../packages/client/writes.ts'

const link = {
  id: 'my-link_1234',
  type: 'bookmark',
  parentid: 'toolbar',
  title: 'Old',
  bmkUri: 'https://example.org/',
  tags: ['old'],
  future: { nested: true },
}
const folder = {
  id: 'toolbar',
  type: 'folder',
  parentid: 'places',
  title: 'Toolbar',
  children: ['before______', link.id, 'after_______'],
  future: [1, 2],
}

function fixture(
  values: { id: string; [field: string]: unknown }[] = [folder, link],
  status: WriteResult['status'] = 'committed',
) {
  const batches: ConditionalBatch[] = []
  const snapshot: Snapshot = {
    did: 'did:plc:test',
    keyId: 'generation',
    revision: 'pinned',
    collections: new Map(),
    async page() {
      throw new Error('Unexpected scan')
    },
    async getMany(collection, ids) {
      assert.equal(collection, 'bookmarks')
      return new Map(
        values
          .filter((value) => ids.includes(value.id))
          .map((value) => [
            value.id,
            { id: value.id, modified: 1, payload: JSON.stringify(value) },
          ]),
      )
    },
    async commit(batch) {
      batches.push(batch)
      return status === 'committed' ? { status, id: batch.targetId } : { status }
    },
  }
  const crypto: LocalCrypto = {
    async decrypt(collection, row) {
      assert.equal(collection, 'bookmarks')
      return JSON.parse(row.payload)
    },
    async encrypt(collection, value) {
      assert.equal(collection, 'bookmarks')
      return { id: value.id, payload: JSON.stringify({ encrypted: value }) }
    },
  }
  function replacements(targetId: string) {
    assert.equal(batches.length, 1)
    const { records, ...condition } = batches[0]
    assert.deepEqual(condition, {
      [sealed]: true,
      did: snapshot.did,
      keyId: snapshot.keyId,
      ifRevision: snapshot.revision,
      targetId,
      collection: 'bookmarks',
    })
    return records.map(({ id, payload }) => {
      const { encrypted } = JSON.parse(payload)
      assert.equal(encrypted.id, id)
      return encrypted
    })
  }
  return { writes: bookmarkWrites(snapshot, crypto), replacements, batches, crypto, snapshot }
}

const input = { parentId: folder.id, title: '新', url: 'https://example.org/new' }

const nested = {
  ...folder,
  id: folder.children[0],
  parentid: folder.id,
  children: [],
  title: 'Reading',
}

test('rename and delete user folders without discarding unrelated fields or children', async () => {
  const rename = fixture([nested])
  await rename.writes.update(nested.id, { title: 'Books' })
  assert.deepEqual(rename.replacements(nested.id), [{ ...nested, title: 'Books' }])
  const remove = fixture([folder, nested])
  await remove.writes.delete(nested.id)
  assert.deepEqual(remove.replacements(nested.id), [
    { id: nested.id, deleted: true },
    { ...folder, children: folder.children.slice(1) },
  ])
  const blocked = fixture([folder, { ...nested, children: ['inside______'] }])
  await assert.rejects(blocked.writes.delete(nested.id), /not empty/)
  await assert.rejects(blocked.writes.update(nested.id, { url: input.url }))
  await assert.rejects(blocked.writes.update(folder.id, { title: 'Root' }))
  assert.equal(blocked.batches.length, 0)
})

test('reorder accepts only complete permutations and writes just the parent', async () => {
  const { writes, replacements } = fixture([folder])
  for (const order of [
    [],
    [...folder.children, link.id],
    [link.id, link.id, nested.id],
    [link.id, nested.id, 'unknown_____'],
  ])
    await assert.rejects(writes.reorder(folder.id, order))
  const reversed = [...folder.children].reverse()
  await writes.reorder(folder.id, reversed)
  assert.deepEqual(replacements(folder.id), [{ ...folder, children: reversed }])
})

test('move uses final positions and preserves folder subtrees across roots', async () => {
  const local = fixture()
  for (const position of [-1, 0.5, 3])
    await assert.rejects(local.writes.move(link.id, { parentId: folder.id, position }))
  assert.deepEqual(await local.writes.move(link.id, { parentId: folder.id, position: 2 }), {
    status: 'committed',
    id: link.id,
  })
  assert.deepEqual(local.replacements(folder.id), [
    { ...folder, children: [nested.id, folder.children[2], link.id] },
  ])
  const mobile = { ...folder, id: 'mobile', title: 'Mobile', children: ['other_______'] }
  const subtree = { ...nested, children: ['inside______'] }
  const move = fixture([folder, mobile, subtree])
  await move.writes.move(nested.id, { parentId: mobile.id, position: 0 })
  assert.deepEqual(move.replacements(nested.id), [
    { ...subtree, parentid: mobile.id, parentName: mobile.title },
    { ...folder, children: folder.children.slice(1) },
    { ...mobile, children: [nested.id, ...mobile.children] },
  ])
})

test('folder moves reject descendants, invalid ancestry and duplicate membership before commit', async () => {
  const child = { ...nested, id: 'child_______', parentid: nested.id, children: ['grandchild__'] }
  const grandchild = { ...nested, id: child.children[0], parentid: child.id }
  const { writes, batches } = fixture([
    folder,
    { ...nested, children: [child.id] },
    child,
    grandchild,
    { ...nested, id: 'orphan______', parentid: 'missing_____' },
    { ...folder, id: 'mobile' },
  ])
  for (const parentId of [nested.id, child.id, grandchild.id, 'orphan______', 'mobile'])
    await assert.rejects(writes.move(nested.id, { parentId }))
  assert.equal(batches.length, 0)
})

test('create appends a fresh Firefox GUID and publishes both encrypted records together', async () => {
  const { writes, replacements } = fixture()
  const result = await writes.create(input)
  assert.equal(result.status, 'committed')
  const { id } = result
  assert.match(id, /^[\w-]{12}$/)
  const [created, parent] = replacements(id)
  assert.ok(Number.isSafeInteger(created.dateAdded))
  assert.deepEqual(created, {
    id,
    type: 'bookmark',
    parentid: folder.id,
    parentName: folder.title,
    title: input.title,
    bmkUri: input.url,
    dateAdded: created.dateAdded,
  })
  assert.deepEqual(parent, { ...folder, children: [...folder.children, id] })
})

test('separators carry their position and move or delete atomically with the folder', async () => {
  const add = fixture()
  const result = await add.writes.createSeparator({ parentId: folder.id, position: 1 })
  assert.equal(result.status, 'committed')
  const [separator, parent] = add.replacements(result.id)
  assert.equal(separator.type, 'separator')
  assert.equal(separator.pos, 1)
  assert.equal(parent.children[1], result.id)
  const move = fixture([separator, parent])
  await assert.rejects(move.writes.update(result.id, { title: 'invalid' }))
  await move.writes.move(result.id, { parentId: folder.id, position: 0 })
  const [first, reordered] = move.replacements(result.id)
  assert.equal(first.pos, 0)
  assert.equal(reordered.children[0], result.id)
  const remove = fixture([first, reordered])
  await remove.writes.delete(result.id)
  assert.deepEqual(remove.replacements(result.id), [{ id: result.id, deleted: true }, folder])
})

test('delete removes only the matching child and publishes a minimal encrypted tombstone', async () => {
  const { writes, replacements } = fixture()
  await writes.delete(link.id)
  assert.deepEqual(replacements(link.id), [
    { id: link.id, deleted: true },
    { ...folder, children: ['before______', 'after_______'] },
  ])
})

test('updates preserve unknown fields, map url to bmkUri and never retry ambiguous results', async () => {
  for (const status of ['conflict', 'unknown'] as const) {
    const { writes, replacements } = fixture([link], status)
    const patch = status === 'conflict' ? { title: '' } : { url: input.url }
    assert.deepEqual(await writes.update(link.id, patch), { status })
    assert.deepEqual(replacements(link.id), [
      { ...link, ...(status === 'conflict' ? { title: '' } : { bmkUri: input.url }) },
    ])
  }
})

test('rejects unsafe URLs, invalid IDs and attempts to change other fields', async () => {
  const { writes, batches } = fixture()
  for (const url of ['javascript:alert(1)', 'relative', 'data:text/html,test']) {
    await assert.rejects(writes.create({ ...input, url }))
    await assert.rejects(writes.update(link.id, { url }))
  }
  const move = { title: 'New', parentid: 'mobile' }
  await assert.rejects(writes.update(link.id, move))
  await assert.rejects(writes.create({ ...input, parentId: 'places' }))
  await assert.rejects(writes.delete('toolbar'))
  assert.equal(batches.length, 0)
})

test('rejects invalid and mismatched link IDs even when storage returns a link', async () => {
  for (const id of ['toolbar', 'root________', 'invalid/id__']) {
    const { writes, batches } = fixture([{ ...link, id }])
    await assert.rejects(writes.update(id, { title: 'New' }))
    assert.equal(batches.length, 0)
  }
  const { writes, crypto, batches } = fixture()
  crypto.decrypt = async () => ({ ...link, id: 'another_link' })
  await assert.rejects(writes.update(link.id, { title: 'New' }))
  assert.equal(batches.length, 0)
})

test('missing, deleted, unsupported and inconsistent records cannot be overwritten', async () => {
  for (const value of [
    { ...link, deleted: true },
    { ...link, type: 'query' },
    { ...folder, id: link.id },
  ]) {
    const { writes, batches } = fixture([value, folder])
    await assert.rejects(writes.update(link.id, { title: 'New' }))
    await assert.rejects(writes.delete(link.id))
    assert.equal(batches.length, 0)
  }
  for (const children of [[], [link.id, link.id], [link.id, 'bad']]) {
    const { writes, batches } = fixture([link, { ...folder, children }])
    await assert.rejects(writes.delete(link.id))
    assert.equal(batches.length, 0)
  }
  await assert.rejects(fixture([link]).writes.delete(link.id))
})

test('a generated ID collision or failure to encrypt the parent prevents publication', async () => {
  const { writes, snapshot, batches, crypto } = fixture()
  const read = snapshot.getMany
  snapshot.getMany = async (collection, ids) => {
    const rows = new Map(await read(collection, ids))
    const collision = ids.find((id) => id !== folder.id)
    assert.ok(collision)
    return rows.set(collision, { id: collision, modified: 1, payload: '' })
  }
  await assert.rejects(writes.create(input), /collision/)
  snapshot.getMany = read
  const encrypt = crypto.encrypt
  crypto.encrypt = async (collection, value) => {
    if (value.id === folder.id) throw new Error('Encryption failed')
    return encrypt(collection, value)
  }
  await assert.rejects(writes.delete(link.id), /Encryption failed/)
  assert.equal(batches.length, 0)
})
