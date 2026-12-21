import type { Snapshot, StoredRecord } from '../../packages/client/types.ts'

interface Item {
  id: string
  kind: 'space' | 'folder' | 'tab' | 'split'
  label: string
  icon: string
  url: string
  workspace: string
  container: string
  folder: string
  children: string[]
  pinned: boolean
  essential: boolean
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

export function isZenImage(icon: string) {
  return (
    icon.length <= 65536 &&
    /^data:image\/(?:png|jpeg|webp|gif|x-icon|svg\+xml);base64,[a-z0-9+/]+={0,2}$/i.test(icon)
  )
}

function item(id: string, value: unknown): Item | undefined {
  if (!value || typeof value !== 'object' || ('deleted' in value && value.deleted)) return
  if (!('kind' in value && 'data' in value) || !value.data || typeof value.data !== 'object') return
  const { kind } = value
  if (kind !== 'space' && kind !== 'folder' && kind !== 'tab' && kind !== 'split') return
  const data = value.data as Record<string, unknown>
  const icon = text(data.icon)
  return {
    id,
    kind,
    label: text(data.staticLabel) || text(data.name) || text(data.title),
    icon: icon.length <= 16 || isZenImage(icon) ? icon : '',
    url: text(data.url),
    workspace: text(data.workspaceUuid),
    container: text(data.containerGuid) || 'default',
    folder: text(kind === 'folder' ? data.parentFolderId : data.folderId),
    children: ids(kind === 'split' ? data.tabs : data.children),
    pinned: kind === 'folder' || data.pinned === true,
    essential: kind === 'tab' && data.essential === true,
  }
}

export { webLink } from './bookmark-links.ts'

export type ZenNode = Pick<
  Item,
  'id' | 'kind' | 'label' | 'icon' | 'url' | 'essential' | 'pinned'
> & { entries: ZenNode[] }

export async function readZen(
  snapshot: Pick<Snapshot, 'page'>,
  decrypt: (record: StoredRecord) => Promise<unknown>,
  signal: AbortSignal,
  progress: (count: number) => void,
  after?: number,
) {
  const records = new Map<string, unknown>()
  let cursor,
    count = 0,
    unreadable = 0
  do {
    const page = await snapshot.page('spaces', { cursor, limit: 100, signal, after })
    for (let i = 0; i < page.items.length; i += 8) {
      signal.throwIfAborted()
      const batch = page.items.slice(i, i + 8)
      const results = await Promise.allSettled(batch.map(async (record) => decrypt(record)))
      signal.throwIfAborted()
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') records.set(batch[index].id, result.value)
        else unreadable++
      })
    }
    signal.throwIfAborted()
    progress((count += page.items.length))
    cursor = page.next
  } while (cursor)
  // Incremental callers build the tree only after merging the complete map.
  return {
    records,
    unreadable,
    get spaces() {
      return zenTree(records)
    },
  }
}

export function zenTree(records: ReadonlyMap<string, unknown>) {
  const items = new Map<string, Item>()
  let spaceOrder: string[] = []
  let essentialOrder: string[] = []
  for (const [id, value] of records) {
    if (id === 'layout') {
      const layout = (value as { data?: Record<string, unknown> } | null)?.data
      if (!layout) continue
      spaceOrder = ids(layout.spaces)
      if (layout.essentials && typeof layout.essentials === 'object')
        essentialOrder = Object.values(layout.essentials).flatMap(ids)
      continue
    }
    const row = item(id, value)
    if (row) items.set(row.id, row)
  }

  // Prefer explicit child order. Backfill tabs missing from a parent's list
  // using their own references, and keep orphans accessible.
  const parents = new Map<string, string>()
  const children = new Map<string, string[]>()
  function attach(id: string, parent: string) {
    const row = items.get(id)
    if (!row || row.kind === 'space' || parents.has(id) || id === parent) return
    parents.set(id, parent)
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent)!.push(id)
  }
  // Layout lists precede unlisted records, regardless of Sync modification time.
  const rows = [...new Set([...spaceOrder, ...essentialOrder, ...items.keys()])].flatMap(
    (id) => items.get(id) ?? [],
  )
  for (const kind of ['split', 'folder', 'space']) {
    for (const row of rows) {
      if (row.kind === kind) for (const id of row.children) attach(id, row.id)
    }
  }
  for (const row of rows) {
    if (items.get(row.folder)?.kind === 'folder') attach(row.id, row.folder)
    if (items.get(row.workspace)?.kind === 'space') attach(row.id, row.workspace)
  }
  const visited = new Set<string>()
  function build(id: string, depth = 0): ZenNode[] {
    if (visited.has(id) || depth > 32) return []
    visited.add(id)
    const row = items.get(id)!
    const entries = (children.get(id) ?? []).flatMap((child) => build(child, depth + 1))
    // Keep split panes together at the split's position in its parent.
    if (row.kind === 'split') return entries
    return [{ ...row, entries }]
  }
  // Essentials without a workspace are shared by all spaces in their container.
  const spaces: ZenNode[] = []
  const byContainer = new Map<string, ZenNode[]>()
  for (const row of rows) {
    if (row.kind !== 'space') continue
    const [space] = build(row.id)
    spaces.push(space)
    if (!byContainer.has(row.container)) byContainer.set(row.container, [])
    byContainer.get(row.container)!.push(space)
  }
  for (const row of rows) {
    if (!row.essential || row.workspace || parents.has(row.id)) continue
    const matches = byContainer.get(row.container)
    if (!matches) continue
    const entries = build(row.id)
    for (const space of matches) space.entries.push(...entries)
  }
  const other = rows.filter((row) => !parents.has(row.id)).flatMap((row) => build(row.id))
  for (const row of rows) other.push(...build(row.id))
  if (other.length)
    spaces.push({
      id: '',
      kind: 'space',
      label: 'Unassigned',
      icon: '',
      url: '',
      essential: false,
      pinned: false,
      entries: other,
    })
  return spaces
}
