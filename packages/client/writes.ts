import {
  sealed,
  type BookmarkLocation,
  type BookmarkWrites,
  type LocalCrypto,
  type Snapshot,
  type StoredRecord,
  type WriteResult,
} from './types.js'
import { SyncConflictError } from './storage.js'
import { bookmark } from './views.js'
import { object, text } from './validation.js'

const collection = 'bookmarks'
const roots = new Set(['menu', 'toolbar', 'unfiled', 'mobile'])
const reserved = new Set([
  'root________',
  'menu________',
  'toolbar_____',
  'unfiled_____',
  'mobile______',
  'tags________',
])

function guid(id: string) {
  if (!/^[\w-]{12}$/.test(text(id)) || reserved.has(id)) throw new Error('Invalid bookmark ID')
}

function folderId(id: string) {
  if (!roots.has(id)) guid(id)
}

export function newId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(9))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
}

function url(value: unknown) {
  const input = text(value)
  let parsed: URL
  try {
    parsed = new URL(input)
  } catch {
    throw new Error('Invalid bookmark URL')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    throw new Error('Unsupported bookmark URL')
  return input
}

type RecordValue = { id: string; [key: string]: unknown }

function insert(children: Set<string>, id: string, position = children.size) {
  if (!Number.isSafeInteger(position) || position < 0 || position > children.size)
    throw new RangeError('Invalid bookmark position')
  if (children.has(id)) throw new Error('Duplicate bookmark child')
  const ordered = [...children]
  ordered.splice(position, 0, id)
  return ordered
}

export function bookmarkWrites(snapshot: Snapshot, crypto: LocalCrypto): BookmarkWrites {
  const { did, keyId, revision } = snapshot

  async function read(id: string, rows: ReadonlyMap<string, StoredRecord>) {
    const row = rows.get(id)
    if (!row || row.id !== id) throw new Error('Missing or mismatched bookmark')
    const raw = object(await crypto.decrypt(collection, row))
    if (raw.id !== id || (raw.deleted !== undefined && raw.deleted !== false))
      throw new Error('Invalid or deleted bookmark')
    return { raw, view: bookmark(raw) }
  }

  async function item(id: string) {
    guid(id)
    const { raw, view } = await read(id, await snapshot.getMany(collection, [id]))
    if (
      (view.kind !== 'bookmark' && view.kind !== 'folder' && view.kind !== 'separator') ||
      !view.parentId ||
      view.parentId === id
    )
      throw new Error('Expected bookmark link or user folder')
    folderId(view.parentId)
    if (view.kind === 'folder') validateChildren(id, view.children)
    return { raw, view, parentId: view.parentId }
  }

  function validateChildren(id: string, ids: readonly string[]) {
    const children = new Set(ids)
    for (const child of children) guid(child)
    if (children.size !== ids.length || children.has(id)) throw new Error('Invalid folder children')
    return children
  }

  async function folder(id: string, rows?: ReadonlyMap<string, StoredRecord>) {
    folderId(id)
    const { raw, view } = await read(id, rows ?? (await snapshot.getMany(collection, [id])))
    if (view.kind !== 'folder') throw new Error('Expected bookmark folder')
    return {
      raw: { ...raw, id },
      children: validateChildren(id, view.children),
      title: view.title,
      parentId: view.parentId,
    }
  }

  async function commit(target: RecordValue, ...others: RecordValue[]) {
    const values = [target, ...others]
    const records = await Promise.all(values.map((value) => crypto.encrypt(collection, value)))
    return snapshot.commit({
      [sealed]: true,
      did,
      keyId,
      ifRevision: revision,
      collection,
      targetId: target.id,
      records,
    })
  }

  async function create({ parentId, position }: BookmarkLocation, fields: Record<string, unknown>) {
    const id = newId()
    guid(id)
    folderId(parentId)
    const rows = await snapshot.getMany(collection, [parentId, id])
    if (rows.has(id)) throw new Error('Bookmark ID collision')
    const parent = await folder(parentId, rows)
    return commit(
      {
        id,
        ...fields,
        ...(fields.type === 'separator' && { pos: position ?? parent.children.size }),
        parentid: parentId,
        parentName: parent.title,
        dateAdded: Date.now(),
      },
      { ...parent.raw, children: insert(parent.children, id, position) },
    )
  }

  // The head can change before we even finish reading the affected records.
  function conditional<T extends unknown[]>(write: (...args: T) => Promise<WriteResult>) {
    return async (...args: T): Promise<WriteResult> => {
      try {
        return await write(...args)
      } catch (error) {
        if (error instanceof SyncConflictError) return { status: 'conflict' }
        throw error
      }
    }
  }

  const operations: BookmarkWrites = {
    async create(input) {
      return create(input, { type: 'bookmark', title: text(input.title), bmkUri: url(input.url) })
    },
    async createFolder(input) {
      return create(input, { type: 'folder', title: text(input.title), children: [] })
    },
    async createSeparator(input) {
      return create(input, { type: 'separator' })
    },
    async reorder(parentId, children) {
      const order = [...children]
      const parent = await folder(parentId)
      if (order.length !== parent.children.size || !order.every((id) => parent.children.delete(id)))
        throw new Error('Expected each existing child exactly once')
      return commit({ ...parent.raw, children: order })
    },
    async move(id, { parentId, position }) {
      folderId(parentId)
      if (id === parentId) throw new Error('Cannot move a folder into itself')
      const target = await item(id)
      const same = target.parentId === parentId
      const rows = await snapshot.getMany(
        collection,
        same ? [parentId] : [target.parentId, parentId],
      )
      const source = await folder(target.parentId, rows)
      if (!source.children.delete(id)) throw new Error('Bookmark missing from parent')
      if (same) {
        const children = insert(source.children, id, position)
        if (target.view.kind === 'separator')
          return commit(
            { ...target.raw, id, pos: children.indexOf(id) },
            { ...source.raw, children },
          )
        const result = await commit({
          ...source.raw,
          children,
        })
        return result.status === 'committed' ? { ...result, id } : result
      }
      const destination = await folder(parentId, rows)
      const children = insert(destination.children, id, position)
      if (target.view.kind === 'folder') {
        // Walk only the destination ancestry, never the moved subtree.
        const seen = new Set([id, ...target.view.children])
        let current = destination
        while (!roots.has(current.raw.id)) {
          if (seen.has(current.raw.id) || !current.parentId)
            throw new Error('Invalid folder ancestry')
          seen.add(current.raw.id)
          const ancestor =
            current.parentId === source.raw.id ? source : await folder(current.parentId)
          if (!ancestor.children.has(current.raw.id))
            throw new Error('Inconsistent folder ancestry')
          current = ancestor
        }
      }
      return commit(
        {
          ...target.raw,
          id,
          parentid: parentId,
          parentName: destination.title,
          ...(target.view.kind === 'separator' && { pos: children.indexOf(id) }),
        },
        { ...source.raw, children: [...source.children] },
        { ...destination.raw, children },
      )
    },
    async update(id, patch) {
      const changes = object(patch)
      const keys = Object.keys(changes)
      if (!keys.length || keys.some((key) => key !== 'title' && key !== 'url'))
        throw new Error('Invalid bookmark patch')
      const fields = {
        ...(keys.includes('title') && { title: text(changes.title) }),
        ...(keys.includes('url') && { bmkUri: url(changes.url) }),
      }
      const { raw, view } = await item(id)
      if (view.kind === 'separator') throw new Error('Use move to reposition a separator')
      if (view.kind === 'folder' && keys.includes('url'))
        throw new Error('Folders cannot have URLs')
      return commit({ ...raw, id, ...fields })
    },
    async delete(id) {
      const { parentId, view } = await item(id)
      if (view.kind === 'folder' && view.children.length) throw new Error('Folder is not empty')
      const { raw, children } = await folder(parentId)
      if (!children.delete(id)) throw new Error('Bookmark missing from parent')
      return commit({ id, deleted: true }, { ...raw, id: parentId, children: [...children] })
    },
  }
  return {
    create: conditional(operations.create),
    createFolder: conditional(operations.createFolder),
    createSeparator: conditional(operations.createSeparator),
    reorder: conditional(operations.reorder),
    move: conditional(operations.move),
    update: conditional(operations.update),
    delete: conditional(operations.delete),
  }
}
