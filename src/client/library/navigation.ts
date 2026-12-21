import { nextTick } from 'vue'
import type { BookmarkItem, LibraryState, Change, Location } from './controller.ts'
type Items = LibraryState['items']
export const pageSize = 100

export function focusRow(status: 'revealed' | 'pending') {
  const row = document.querySelector<HTMLElement>(`#rows .${status}`)
  const target = row ?? document.querySelector<HTMLElement>('#trail')
  target?.focus({ preventScroll: true })
  return { row, target }
}

function focusFirstResult() {
  // The workspace switcher precedes the tabs, and collapsed folders still
  // contain links in the DOM. Only move focus to a visible result.
  const results = document.querySelector('#rows .zen-panel') ?? document.querySelector('#rows')
  const firstVisible = (selector: string) => {
    for (const element of results?.querySelectorAll<HTMLElement>(selector) ?? []) {
      if (element.checkVisibility({ visibilityProperty: true })) return element
    }
  }
  const target =
    firstVisible('a[href], button:enabled') ??
    firstVisible('summary') ??
    document.querySelector<HTMLElement>('#trail')
  target?.focus()
}

export const roots = new Map([
  ['toolbar', 'Bookmarks Toolbar'],
  ['menu', 'Bookmarks Menu'],
  ['unfiled', 'Other Bookmarks'],
  ['mobile', 'Mobile Bookmarks'],
])

// These are views only. Never add them to the item map used by the editor.
export const shortcuts = [
  { id: undefined, text: 'All bookmarks', glyph: 'all' },
  { id: 'recent', text: 'Recently added', glyph: 'recent' },
]

export function rootFolders(items: Items, hidden?: ReadonlySet<string>) {
  const folders: BookmarkItem[] = []
  for (const id of roots.keys()) {
    if (hidden?.has(id)) continue
    const item = items.get(id)
    if (item?.kind === 'folder') folders.push(item)
  }
  return folders
}

export function path(items: Items, id?: string) {
  const result: BookmarkItem[] = []
  const seen = new Set()
  while (id && items.get(id)?.kind === 'folder' && !seen.has(id)) {
    seen.add(id)
    result.unshift(items.get(id)!)
    id = items.get(id)!.parentId
  }
  return result
}

export function visibleItems(
  items: Items,
  current: BookmarkItem | undefined,
  folder: string | undefined,
  query: string,
  hiddenRoots?: ReadonlySet<string>,
) {
  if (query) {
    const terms = query.split(/\s+/)
    return [...items.values()].filter((item) => {
      const text = `${item.title} ${item.url ?? ''}`.toLowerCase()
      return terms.every((term) => text.includes(term))
    })
  }
  if (folder === 'root') return rootFolders(items, hiddenRoots)
  if (current) return (current.children ?? []).flatMap((id) => items.get(id) ?? [])
  const links = [...items.values()].filter((x) => x.kind === 'bookmark')
  return folder === 'recent'
    ? links
        .filter((x) => x.dateAdded)
        .sort((a, b) => b.dateAdded! - a.dateAdded!)
        .slice(0, 50)
    : links
}

export type ViewHistory = Map<string, Location & { y: number; zenId?: string }>

export function navigation(
  state: LibraryState,
  actions: { publish(): void; loadSpaces(): Promise<void> },
  signal: AbortSignal,
  sharedViews?: ViewHistory,
) {
  const views: ViewHistory = sharedViews ?? new Map()
  // Shared history spans controllers. The hidden verification screen's
  // scroll position must never replace that of the last visible rows.
  let awaitingContent = !!sharedViews
  const home = state.zenOnly ? 'live' : state.demo ? undefined : 'root'
  state.folder ??= home
  // Only random handles enter session history. Search text and folder IDs stay in this session.
  const pathname = state.zenOnly ? '/zen' : '/bookmarks'
  function ownsEntry() {
    return globalThis.location?.pathname.toLowerCase().replace(/\/+$/, '') === pathname
  }
  const restoration = history.scrollRestoration
  history.scrollRestoration = 'manual'
  signal.addEventListener('abort', () => {
    history.scrollRestoration = restoration
  })
  function remember() {
    if (awaitingContent || !ownsEntry()) return
    const { folder, limit, query, reveal, zenId } = state
    views.set(state.view, { folder, limit, query, reveal, zenId, y: scrollY })
  }
  function entry(push: boolean) {
    if (push) remember()
    // Back changes the URL before Overview finishes loading. A still-mounted
    // library (or a late unlock) must never overwrite that entry or prune Forward.
    if (signal.aborted || !ownsEntry()) return
    const view = crypto.getRandomValues(new Uint32Array(4)).join('-')
    if (push)
      history.pushState(
        { ...history.state, position: (history.state?.position ?? 0) + 1, view },
        '',
      )
    else history.replaceState({ ...history.state, view }, '')
    state.view = view
  }
  function resetFolder(folder?: string, reveal?: string) {
    Object.assign(state, { overlay: undefined, folder, reveal, query: '', limit: pageSize })
  }
  function restore(handle?: string) {
    const saved = handle && views.get(handle)
    if (!handle || !saved) {
      entry(false)
      resetFolder(home)
      return
    }
    state.view = handle
    const { y, ...location } = saved
    Object.assign(state, location, { overlay: undefined })
    return y
  }
  restore(history.state?.view)
  function restoreScroll() {
    if (!awaitingContent || signal.aborted) return
    awaitingContent = false
    scrollTo(0, views.get(state.view)?.y ?? 0)
    remember()
  }
  function syncView() {
    const { items, folder, hiddenRoots } = state
    if (state.zenOnly) state.folder = 'live'
    else if (
      folder !== undefined &&
      folder !== 'root' &&
      folder !== 'recent' &&
      !(folder === 'live' && state.hasZen) &&
      items.get(folder)?.kind !== 'folder'
    )
      state.folder = home
    for (const id of hiddenRoots) {
      const item = items.get(id)
      if (id === state.folder || item?.kind !== 'folder' || item.children?.length)
        hiddenRoots.delete(id)
    }
    if (state.reveal) {
      const index = items.get(state.folder!)?.children?.indexOf(state.reveal) ?? -1
      state.limit = Math.max(state.limit, index + 1)
    }
    remember()
    actions.publish()
    if (!state.preview && state.folder === 'live' && !state.zen && !state.zenError)
      void actions.loadSpaces()
  }
  async function focusView(y?: number) {
    await nextTick()
    if (signal.aborted) return
    const field =
      y !== undefined && state.query && document.querySelector<HTMLInputElement>('#find')
    if (field) field.focus({ preventScroll: true })
    const row = field ? undefined : focusRow('revealed').row
    if (y !== undefined || !row) scrollTo(0, y ?? 0)
    else row.scrollIntoView({ block: 'center' })
    remember()
  }
  function go(folder?: string, reveal?: string) {
    if (state.folder !== folder || reveal || state.query) entry(true)
    resetFolder(folder, reveal)
    syncView()
    focusView()
  }
  function selectSpace(id: string) {
    if (state.zenId === id) return
    entry(true)
    state.zenId = id
    state.query = ''
    syncView()
  }
  addEventListener(
    'scroll',
    () => {
      if (awaitingContent) return
      const saved = views.get(state.view)
      if (saved) saved.y = scrollY
    },
    { signal },
  )
  addEventListener(
    'popstate',
    (event) => {
      // The router owns cross-view traversal. Don't replace the destination
      // handle while it is still mounting its controller.
      if (!ownsEntry()) return
      const y = restore((event as PopStateEvent).state?.view)
      if (!state.ready) return
      syncView()
      if (!awaitingContent) focusView(y ?? 0)
    },
    { signal },
  )
  function search(query: string, resetScroll = true) {
    if (!state.query && query) entry(true)
    Object.assign(state, { query, limit: pageSize, reveal: undefined })
    syncView()
    if (resetScroll) scrollTo(0, 0)
  }
  async function clearSearch(source?: 'empty') {
    search('', source !== 'empty')
    // Let the clear button unmount before focusing the updated sticky field.
    await nextTick()
    if (signal.aborted || state.overlay || state.query) return
    const field = document.querySelector<HTMLInputElement>('#library #find')
    if (!field?.checkVisibility({ visibilityProperty: true })) return
    field.focus({ preventScroll: true })
    const { top, bottom } = field.getBoundingClientRect()
    if (top < 0 || bottom > innerHeight) field.scrollIntoView({ block: 'nearest' })
  }
  document.addEventListener(
    'keydown',
    (event) => {
      if (
        !state.ready ||
        state.overlay ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return
      const field = document.querySelector<HTMLInputElement>('#find')
      if (!field) return
      if (event.target === field) {
        if (event.key === 'Escape' && field.value) {
          event.preventDefault()
          clearSearch()
        } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
          event.preventDefault()
          focusFirstResult()
        }
      } else if (
        event.key === '/' &&
        event.target instanceof Element &&
        !event.target.matches('input, textarea, select, [contenteditable]')
      ) {
        event.preventDefault()
        field.focus()
        field.select()
      }
    },
    { signal },
  )
  function replaceTemporaryId(id?: string, fallback?: string) {
    for (const saved of [state, ...views.values()]) {
      if (saved.folder === state.pending) saved.folder = id ?? fallback
      if (saved.reveal === state.pending) saved.reveal = id
    }
    if (state.pending && state.expanded.delete(state.pending) && id) state.expanded.add(id)
  }
  function showChange(change: Change, preview: { id: string; items: Items }) {
    const deleting = change.type === 'delete'
    const destination =
      (deleting && state.folder === change.id) || (change.type === 'edit' && state.query.trim())
        ? state.items.get(change.id)?.parentId
        : 'parentId' in change
          ? change.parentId
          : undefined
    state.items = preview.items
    state.pending = preview.id
    if (destination && (destination !== state.folder || state.query)) {
      entry(true)
      Object.assign(state, { folder: destination, query: '', limit: pageSize })
    }
    state.reveal = deleting ? undefined : preview.id
    syncView()
    void nextTick(() => {
      if (signal.aborted) return
      const { row, target } = focusRow('pending')
      target?.scrollIntoView({ block: row ? 'center' : 'nearest' })
    })
  }
  function more() {
    const start = state.limit
    state.limit += pageSize
    syncView()
    void nextTick(() => {
      if (!signal.aborted)
        document
          .querySelector('#rows')
          ?.children[start]?.querySelector<HTMLElement>('a,button')
          ?.focus()
    })
  }
  return {
    go,
    selectSpace,
    search,
    clearSearch,
    more,
    syncView,
    restoreScroll,
    replaceTemporaryId,
    showChange,
  }
}
