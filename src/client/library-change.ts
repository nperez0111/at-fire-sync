import type { Bookmark, BookmarkWrites } from '../../packages/client/index.ts'
import { addBookmark } from './bookmark-add.ts'
import { bookmarkDisplay } from './bookmark-links.ts'

export type LibraryItem = Exclude<Bookmark, { kind: 'deleted' | 'unsupported' }> & {
  id: string
  savedTitle?: string
  link?: URL
}
type Fields = { title: string; url?: string }
type Change =
  | { type: 'add'; parentId: string; fields: Fields }
  | { type: 'edit'; id: string; fields: Fields }
  | { type: 'move'; id: string; parentId: string; position?: number }
  | { type: 'delete'; id: string }

// Keep the confirmed map and its child arrays intact for instant rollback.
// The temporary ID is for navigation only; Sync assigns the real GUID.
export function previewChange(
  before: ReadonlyMap<string, LibraryItem>,
  change: Change,
  id = change.type === 'add' ? `pending-${crypto.randomUUID()}` : change.id,
) {
  const items = new Map(before)
  function children(parentId: string) {
    const folder = items.get(parentId)
    if (folder?.kind !== 'folder') throw Error('Missing folder')
    const children = [...folder.children]
    items.set(parentId, { ...folder, children })
    return children
  }
  const item = before.get(id)
  if (change.type === 'delete' || change.type === 'move') {
    if (!item?.parentId) throw Error('Missing parent')
    const source = children(item.parentId)
    const index = source.indexOf(id)
    if (index < 0) throw Error('Missing child')
    source.splice(index, 1)
    if (change.type === 'delete') items.delete(id)
    else items.set(id, { ...item, parentId: change.parentId })
  } else if (change.type === 'edit') {
    if (!item || item.kind === 'separator') throw Error('Missing bookmark or folder')
    const { title } = change.fields
    if (item.kind === 'folder') items.set(id, { ...item, savedTitle: title, title })
    else {
      const url = change.fields.url ?? item.url
      items.set(id, { ...item, savedTitle: title, url, ...bookmarkDisplay(title, url) })
    }
  } else {
    const { title, url } = change.fields
    const entry = { id, parentId: change.parentId, savedTitle: title }
    items.set(
      id,
      url === undefined
        ? { ...entry, kind: 'folder', title, children: [] }
        : {
            ...entry,
            kind: 'bookmark',
            url,
            dateAdded: Date.now(),
            ...bookmarkDisplay(title, url),
          },
    )
  }
  if (change.type === 'add' || change.type === 'move') {
    const target = children(change.parentId)
    const position = change.type === 'move' ? change.position : undefined
    target.splice(position ?? target.length, 0, id)
  }
  return { items, id }
}

export function writeChange(
  api: BookmarkWrites,
  open: () => Promise<BookmarkWrites>,
  change: Change,
) {
  switch (change.type) {
    case 'add':
      return addBookmark(api, open, { ...change.fields, parentId: change.parentId })
    case 'edit':
      return api.update(change.id, change.fields)
    case 'move':
      return api.move(change.id, { parentId: change.parentId, position: change.position })
    case 'delete':
      return api.delete(change.id)
  }
}
