import { nextTick } from 'vue'
import type { BookmarkItem, LibraryState, LibraryActions, Change, Location } from './controller.ts'
type Items = LibraryState['items']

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
) {
  if (query) {
    const terms = query.split(/\s+/)
    return [...items.values()].filter((item) => {
      const text = `${item.title} ${item.url ?? ''}`.toLowerCase()
      return terms.every((term) => text.includes(term))
    })
  }
  if (current) return (current.children ?? []).flatMap((id) => items.get(id) ?? [])
  const links = [...items.values()].filter((x) => x.kind === 'bookmark')
  return folder === 'recent'
    ? links
        .filter((x) => x.dateAdded)
        .sort((a, b) => b.dateAdded! - a.dateAdded!)
        .slice(0, 50)
    : links
}

export function navigation(
  state: LibraryState,
  actions: Pick<LibraryActions, 'publish'> & Partial<Pick<LibraryActions, 'loadSpaces'>>,
  signal: AbortSignal,
) {
  // Only random handles enter session history. Search text and folder IDs stay in this session.
  const views = new Map<string, Location & { y: number }>()
  const restoration = history.scrollRestoration
  history.scrollRestoration = 'manual'
  signal.addEventListener('abort', () => {
    history.scrollRestoration = restoration
    views.clear()
  })
  function remember() {
    const { folder, limit, query, reveal } = state
    views.set(state.view, { folder, limit, query, reveal, y: scrollY })
  }
  function entry(push: boolean) {
    const view = crypto.getRandomValues(new Uint32Array(4)).join('-')
    if (push)
      history.pushState(
        { ...history.state, position: (history.state?.position ?? 0) + 1, view },
        '',
      )
    else history.replaceState({ ...history.state, view }, '')
    state.view = view
  }
  entry(false)
  function syncView() {
    const { items, folder, expanded, hiddenRoots } = state
    if (
      folder !== 'recent' &&
      !(folder === 'live' && state.hasZen) &&
      items.get(folder!)?.kind !== 'folder'
    )
      state.folder = undefined
    for (const id of hiddenRoots)
      if (id === state.folder || items.get(id)?.children?.length) hiddenRoots.delete(id)
    for (const f of path(items, state.folder)) expanded.add(f.id)
    if (state.reveal) {
      const index = items.get(state.folder!)?.children?.indexOf(state.reveal) ?? -1
      state.limit = Math.max(state.limit, index + 1)
    }
    remember()
    actions.publish()
    if (state.folder === 'live' && !state.zen && !state.zenError) void actions.loadSpaces?.()
  }
  async function focusView(y?: number) {
    await nextTick()
    if (signal.aborted) return
    const { row } = focusRow('revealed')
    if (y !== undefined || !row) scrollTo(0, y ?? 0)
    else row.scrollIntoView({ block: 'center' })
    remember()
  }
  function go(folder?: string, reveal?: string) {
    if (state.folder !== folder || reveal || state.query) {
      remember()
      entry(true)
    }
    Object.assign(state, { overlay: undefined, folder, reveal, query: '', limit: 100 })
    syncView()
    focusView()
  }
  addEventListener(
    'scroll',
    () => {
      const saved = views.get(state.view)
      if (saved) saved.y = scrollY
    },
    { signal },
  )
  addEventListener(
    'popstate',
    (event) => {
      if (!state.ready) return
      const handle = (event as PopStateEvent).state?.view
      const saved = views.get(handle)
      if (saved) state.view = handle
      else entry(false)
      Object.assign(state, {
        overlay: undefined,
        folder: saved?.folder,
        reveal: saved?.reveal,
        limit: saved?.limit ?? 100,
        query: saved?.query ?? '',
      })
      syncView()
      focusView(saved?.y ?? 0)
    },
    { signal },
  )
  function search(query: string) {
    if (!state.query && query) entry(true)
    Object.assign(state, { query, limit: 100, reveal: undefined })
    syncView()
    scrollTo(0, 0)
  }
  function clearSearch() {
    search('')
    document.querySelector<HTMLInputElement>('#find')!.focus()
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
      const field = document.querySelector<HTMLInputElement>('#find')!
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
      remember()
      entry(true)
      Object.assign(state, { folder: destination, query: '', limit: 100 })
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
    state.limit += 100
    syncView()
    void nextTick(() => {
      if (!signal.aborted)
        document
          .querySelector('#rows')
          ?.children[start]?.querySelector<HTMLElement>('a,button')
          ?.focus()
    })
  }
  return { go, search, clearSearch, more, syncView, replaceTemporaryId, showChange }
}
