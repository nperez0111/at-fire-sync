import { label } from './device-identity.ts'

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function position(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : Number.MAX_SAFE_INTEGER
}

function currentPage(history: unknown) {
  // Later entries are back history, never substitute them for a blocked URL.
  if (!Array.isArray(history) || typeof history[0] !== 'string') return
  try {
    const url = new URL(history[0])
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url
  } catch {
    return
  }
}

export function readTabs(id: string, value: unknown) {
  if (!object(value) || value.id !== id) return
  if (value.deleted === true) return null
  if ((value.deleted !== undefined && value.deleted !== false) || !Array.isArray(value.tabs)) return

  const groups = object(value.tabGroups) ? value.tabGroups : {}
  const windows = object(value.windows) ? value.windows : {}
  const windowIds = Object.keys(windows).sort((a, b) => {
    const left = windows[a]
    const right = windows[b]
    return position(object(left) && left.index) - position(object(right) && right.index)
  })
  const numbers = new Map(windowIds.map((key, i) => [key, i + 1]))
  const unnamed = new Map<string, number>()
  const tabs = value.tabs.flatMap((tab, key) => {
    if (!object(tab)) return []
    const url = currentPage(tab.urlHistory)
    if (!url) return []
    const title = typeof tab.title === 'string' ? tab.title.trim() || url.host : url.host
    const groupId = typeof tab.tabGroupId === 'string' ? tab.tabGroupId : ''
    const meta = groups[groupId]
    let group = ''
    if (groupId) {
      group = object(meta) ? label(meta.name) : ''
      if (!group) {
        if (!unnamed.has(groupId)) unnamed.set(groupId, unnamed.size + 1)
        group = `Group ${unnamed.get(groupId)}`
      }
    }
    const windowId = typeof tab.windowId === 'string' ? tab.windowId : ''
    if (windowId && !numbers.has(windowId)) numbers.set(windowId, numbers.size + 1)
    const lastUsed =
      typeof tab.lastUsed === 'number' || typeof tab.lastUsed === 'string'
        ? Number(tab.lastUsed)
        : 0
    return [
      {
        key,
        title,
        href: url.href,
        site: url.host,
        group,
        pinned: tab.pinned === true,
        window: numbers.get(windowId) ?? 0,
        index: position(tab.index),
        lastUsed: lastUsed > 0 && lastUsed <= 8.64e12 ? lastUsed : 0,
        search: `${title} ${url.href} ${group}`.toLowerCase(),
      },
    ]
  })
  tabs.sort((a, b) => a.window - b.window || a.index - b.index)
  return { tabs, hidden: value.tabs.length - tabs.length }
}

export type SyncedTab = NonNullable<ReturnType<typeof readTabs>>['tabs'][number]
