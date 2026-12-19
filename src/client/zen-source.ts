import {
  createSyncStorage,
  SyncConflictError,
  type ImportedRecoveryKey,
  type SyncStorageOptions,
} from '../../packages/client/index.ts'
import { sealed } from '../../packages/client/types.ts'
import { readZen, zenTree } from './zen.ts'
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
  return { spaces, destinations, protectedTabs, unreadable, records }
}

export function zenSource(
  options: SyncStorageOptions,
  root: ImportedRecoveryKey,
  signal: AbortSignal,
) {
  type Progress = (loaded: number, total?: number) => void
  async function load(progress: Progress) {
    let total: number | undefined
    const storage = createSyncStorage({
      ...options,
      async request(path, init) {
        const response = await options.request(path, init)
        if (path === '/info/collections' && response.ok) {
          total = Number(response.headers.get('X-Zen-Count')) || undefined
          progress(0, total)
        }
        return response
      },
    })
    const snapshot = await storage.open(root.keyId, { signal })
    const keys = (await snapshot.getMany('crypto', ['keys'], { signal })).get('keys')
    if (!keys) throw Error('Missing keys')
    const local = await root.openKeys(keys)
    const { records, unreadable, spaces } = await readZen(
      snapshot,
      (row) => local.decrypt('spaces', row),
      signal,
      (count) => progress(count, total),
    )
    return {
      ...zenLibrary(records, unreadable, spaces),
      async save(rows: Replacement[]) {
        if (unreadable) throw Error('Incomplete Zen data')
        const encrypted = await Promise.all(rows.map((row) => local.encrypt('spaces', row)))
        signal.throwIfAborted()
        return snapshot.commit({
          [sealed]: true,
          did: snapshot.did,
          keyId: snapshot.keyId,
          ifRevision: snapshot.revision,
          collection: 'spaces',
          targetId: rows[0].id,
          records: encrypted,
        })
      },
    }
  }
  return async (progress: Progress = () => {}) => {
    try {
      return await load(progress)
    } catch (error) {
      if (!(error instanceof SyncConflictError)) throw error
      return load(progress)
    }
  }
}
