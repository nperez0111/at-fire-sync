import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { BookmarkItem } from './controller.ts'
import { visibleItems } from './navigation.ts'

function library() {
  const items = new Map<string, BookmarkItem>()
  for (const id of ['mobile', 'unfiled', 'menu', 'toolbar', 'nested']) {
    const children = id === 'toolbar' ? ['nested', 'second', 'first'] : []
    items.set(id, { id, title: id, kind: 'folder', children })
  }
  for (const id of ['first', 'second']) {
    items.set(id, {
      id,
      title: id,
      kind: 'bookmark',
      url: `https://${id}.test/`,
      parentId: 'toolbar',
      dateAdded: items.size,
    })
  }
  return items
}

test('Bookmarks lists only synced Firefox roots in native order with their direct counts', () => {
  const items = library()
  const folders = visibleItems(items, undefined, 'root', '')
  assert.deepEqual(
    folders.map((f) => [f.id, f.children?.length]),
    [
      ['toolbar', 3],
      ['menu', 0],
      ['unfiled', 0],
      ['mobile', 0],
    ],
  )
  items.delete('mobile')
  assert.deepEqual(visibleItems(items, undefined, 'root', ''), folders.slice(0, 3))
  assert.equal(items.size, 6)
  assert.deepEqual(visibleItems(new Map(), undefined, 'root', ''), [])
})

test('hiding empty roots updates the folder list without dropping synced data', () => {
  const items = library()
  const hidden = new Set(['mobile', 'menu', 'unfiled'])
  const ids = () => visibleItems(items, undefined, 'root', '', hidden).map((item) => item.id)
  assert.deepEqual(ids(), ['toolbar'])
  assert.equal(visibleItems(items, undefined, 'root', 'mobile', hidden)[0], items.get('mobile'))
  hidden.clear()
  assert.deepEqual(ids(), ['toolbar', 'menu', 'unfiled', 'mobile'])
})

test('root search, shortcuts and opening a folder keep distinct result sets and ordering', () => {
  const items = library()
  function ids(folder?: string, query = '') {
    return visibleItems(items, folder ? items.get(folder) : undefined, folder, query).map(
      (item) => item.id,
    )
  }
  assert.deepEqual(ids('root', 'second'), ['second'])
  assert.deepEqual(ids('root', 'nested'), ['nested'])
  assert.deepEqual(ids(), ['first', 'second'])
  assert.deepEqual(ids('recent'), ['second', 'first'])
  assert.deepEqual(ids('toolbar'), ['nested', 'second', 'first'])
})
