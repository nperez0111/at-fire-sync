import type { ImportedRecoveryKey, SyncStorageOptions } from '../../packages/client/index.ts'
import { commitEncrypted } from '../../packages/client/batch.ts'
import { openCollectionKeys, openCountedSnapshot } from './collections/access.ts'
import { readZen, zenTree } from './zen.ts'
import { LibraryPages, mountedReader } from './library/baseline.ts'
import type { LibraryCache } from './library-cache.ts'
import { retryLibraryRead } from './library-read.ts'
import { webLink } from './bookmark-links.ts'

type RecordData = { id: string; kind: string; data: Record<string, unknown> }
type Replacement = RecordData | { id: string; deleted: true }
type Operation =
  | { type: 'add'; title: string; url: string; parent: string }
  | { type: 'move'; id: string; parent: string }
  | { type: 'close'; id: string }

// ZenSpacesSyncModel projects a tab and its parent's ordered child list as
// separate records. Keep every other field (including theme and icon) intact.
export function zenChanges(records: ReadonlyMap<string, unknown>, op: Operation) {
  function get(id: string) {
    const row = records.get(id) as RecordData | undefined
    if (!row || row.id !== id || !row.data || id === 'layout') throw Error('Missing Zen item')
    return row
  }
  function parent(id: string): RecordData & { data: { children: string[] } } {
    const row = get(id)
    if (
      (row.kind !== 'space' && row.kind !== 'folder') ||
      row.data.live ||
      !Array.isArray(row.data.children) ||
      !row.data.children.every((x) => typeof x === 'string')
    )
      throw Error('Unsupported Zen destination')
    return { ...row, data: { ...row.data, children: [...row.data.children] as string[] } }
  }
  const id = op.type === 'add' ? crypto.randomUUID() : op.id
  const changes: Replacement[] = []
  let tab: RecordData
  if (op.type === 'add') {
    if (!webLink(op.url) || records.has(id)) throw Error('Invalid Zen tab')
    tab = {
      id,
      kind: 'tab',
      data: {
        tabId: id,
        title: op.title,
        url: op.url,
        pinned: true,
        essential: false,
        icon: null,
        staticLabel: null,
        hasStaticIcon: false,
        defaultContainer: false,
      },
    }
  } else {
    tab = get(id)
    if (tab.kind !== 'tab' || tab.data.tabId !== id || tab.data.essential)
      throw Error('Protected tab')
    for (const [key, value] of records) {
      const row = value as RecordData
      if (row?.kind === 'split' && Array.isArray(row.data?.tabs) && row.data.tabs.includes(id))
        throw Error('Split tab')
      if (!Array.isArray(row?.data?.children) || !row.data.children.includes(id)) continue
      const source = parent(key)
      if (changes.length || (op.type === 'move' && op.parent === key)) throw Error('Invalid move')
      source.data.children = source.data.children.filter((child) => child !== id)
      changes.push(source)
    }
    if (op.type === 'close') return [{ id, deleted: true } as const, ...changes]
  }
  const target = parent(op.parent)
  const workspace = target.kind === 'space' ? target : get(String(target.data.workspaceUuid))
  if (workspace.kind !== 'space' || target.data.children.includes(id)) throw Error('Invalid space')
  const folderId = target.kind === 'folder' ? target.id : null
  target.data.children.push(id)
  const data = {
    ...tab.data,
    workspaceUuid: workspace.id,
    folderId,
    pinned: !!folderId || tab.data.pinned !== false,
    containerGuid:
      op.type === 'add' ? (workspace.data.containerGuid ?? null) : tab.data.containerGuid,
  }
  return [{ ...tab, data }, ...changes, target]
}

export function zenLibrary(
  records: ReadonlyMap<string, unknown>,
  unreadable = 0,
  spaces = zenTree(records),
  missing = false,
) {
  const destinations: { id: string; label: string }[] = []
  const protectedTabs = new Set<string>()
  for (const [id, value] of records) {
    const row = value as RecordData
    if (row?.kind === 'split' && Array.isArray(row.data?.tabs))
      for (const tab of row.data.tabs) protectedTabs.add(tab)
    if (row?.kind === 'tab' && (row.data?.essential || row.data?.tabId !== id))
      protectedTabs.add(id)
    if (row?.kind === 'folder' && row.data?.live && Array.isArray(row.data.children))
      for (const tab of row.data.children) protectedTabs.add(tab)
  }
  function collect(entries: typeof spaces, path: string[]) {
    for (const row of entries) {
      if (!row.id || row.kind === 'tab') continue
      const data = (records.get(row.id) as RecordData).data
      if (data.live || !Array.isArray(data.children)) continue
      const next = [...path, row.label || 'Untitled']
      destinations.push({ id: row.id, label: next.join(' / ') })
      collect(row.entries, next)
    }
  }
  collect(spaces, [])
  return { spaces, destinations, protectedTabs, unreadable, records, missing }
}

export function zenSource(
  options: SyncStorageOptions,
  root: ImportedRecoveryKey,
  signal: AbortSignal,
  cache?: LibraryCache,
) {
  type Progress = (loaded: number, total?: number) => void
  const reader = mountedReader('spaces', signal, cache)
  let projection: ReturnType<typeof zenLibrary> | undefined
  function clearProjection() {
    projection = undefined
  }
  signal.addEventListener('abort', clearProjection, { once: true })
  function invalidate() {
    clearProjection()
    return reader.invalidate()
  }
  async function load(progress: Progress = () => {}) {
    await reader.beforeOpen()
    const { snapshot, count: total } = await openCountedSnapshot(
      options,
      'spaces',
      root.keyId,
      signal,
      progress,
    )
    const missing = !snapshot.collections.has('spaces')
    if (missing || total === 0) {
      await invalidate()
      if (missing && total) throw Error('Inconsistent Zen metadata')
      return {
        ...zenLibrary(new Map(), 0, [], missing),
        async save(): Promise<never> {
          throw Error('No Zen destinations')
        },
      }
    }
    const { bundle, keys: local } = await openCollectionKeys(
      root,
      snapshot,
      signal,
      () => new Error('Missing keys'),
      invalidate,
    )
    const pages = new LibraryPages(options.request, root)
    pages.keys = bundle
    const { records, unreadable, baseline } = await reader.read(
      snapshot.collections,
      total,
      pages,
      (after) =>
        readZen(
          { page: (name, query) => pages.page(snapshot, name, query) },
          (row) => local.decrypt('spaces', row),
          signal,
          (count) => {
            if (after === undefined) progress(count, total)
          },
          after,
        ),
      () => Error('Incomplete Zen data'),
    )
    signal.throwIfAborted()
    // Reuse only the projection. Every save belongs to the freshly opened
    // snapshot, even when the collection hasn't changed.
    const view = projection?.records === records ? projection : zenLibrary(records, unreadable)
    projection = baseline ? view : undefined
    return {
      ...view,
      async save(rows: Replacement[]) {
        if (unreadable) throw Error('Incomplete Zen data')
        return commitEncrypted(snapshot, local, 'spaces', rows, { signal })
      },
    }
  }
  return retryLibraryRead(signal, load)
}
