import assert from 'node:assert/strict'
import { test } from 'vitest'
import { previewChange, writeChange, type LibraryItem } from '../src/client/library-change.ts'
import type { BookmarkWrites } from '../packages/client/index.ts'

function library() {
  const items = new Map<string, LibraryItem>()
  items.set('menu', { id: 'menu', kind: 'folder', title: 'Menu', children: ['a', 'b', 'c'] })
  items.set('toolbar', { id: 'toolbar', kind: 'folder', title: 'Toolbar', children: [] })
  items.set('a', {
    id: 'a',
    kind: 'bookmark',
    parentId: 'menu',
    title: 'A',
    url: 'https://a.test',
    dateAdded: 1,
  })
  items.set('b', { id: 'b', kind: 'separator', parentId: 'menu' })
  items.set('c', { id: 'c', kind: 'folder', title: 'C', parentId: 'menu', children: [] })
  return items
}

function children(items: ReturnType<typeof library>, id: string) {
  const folder = items.get(id)
  assert.ok(folder?.kind === 'folder')
  return folder.children
}

test('moving, reordering and removing immediately update membership without mutating rollback state', () => {
  const before = library()
  const reordered = previewChange(before, { type: 'move', id: 'a', parentId: 'menu', position: 2 })
  assert.deepEqual(children(reordered.items, 'menu'), ['b', 'c', 'a'])
  const moved = previewChange(before, { type: 'move', id: 'c', parentId: 'toolbar' })
  assert.deepEqual(children(moved.items, 'menu'), ['a', 'b'])
  assert.deepEqual(children(moved.items, 'toolbar'), ['c'])
  assert.equal(moved.items.get('c')?.parentId, 'toolbar')
  const deleted = previewChange(before, { type: 'delete', id: 'b' })
  assert.deepEqual(children(deleted.items, 'menu'), ['a', 'c'])
  assert.ok(!deleted.items.has('b'))
  assert.deepEqual(before, library())
})

test('folder and bookmark previews use the same safe link display as loaded records', () => {
  const before = library()
  const folder = previewChange(before, { type: 'add', parentId: 'menu', fields: { title: 'New' } })
  assert.equal(children(folder.items, 'menu').at(-1), folder.id)
  assert.deepEqual(children(folder.items, folder.id), [])
  const fields = { title: 'New link', url: 'https://example.org' }
  const link = previewChange(before, { type: 'add', parentId: 'toolbar', fields })
  assert.equal(link.items.get(link.id)?.link?.hostname, 'example.org')
  assert.deepEqual(children(link.items, 'toolbar'), [link.id])
  const edited = previewChange(before, { type: 'edit', id: 'a', fields })
  const item = edited.items.get('a')
  assert.ok(item?.kind === 'bookmark')
  assert.equal(item.link?.href, 'https://example.org/')
  assert.equal(item.dateAdded, 1)
  assert.equal(item.title, 'New link')
  const renamed = previewChange(folder.items, {
    type: 'edit',
    id: folder.id,
    fields: { title: 'Changed' },
  })
  assert.equal(renamed.items.get(folder.id)?.savedTitle, 'Changed')
  assert.deepEqual(before, library())
})

test('the preview ID stays local and a lost receipt never resubmits the draft', async () => {
  const fields = { title: 'New link', url: 'https://example.org' }
  const change = { type: 'add', parentId: 'menu', fields } as const
  const before = library()
  const preview = previewChange(before, change)
  let calls = 0
  const unexpected = () => assert.fail('unexpected write')
  const api: BookmarkWrites = {
    async create(input) {
      calls++
      assert.deepEqual(input, { parentId: 'menu', ...fields })
      return { status: 'unknown' }
    },
    createFolder: unexpected,
    createSeparator: unexpected,
    reorder: unexpected,
    update: unexpected,
    delete: unexpected,
    move: unexpected,
  }
  const result = await writeChange(api, () => assert.fail('unexpected replay'), change)
  assert.equal(result.status, 'unknown')
  assert.equal(calls, 1)
  assert.ok(!before.has(preview.id))
})
