export const roots = new Map([
  ['toolbar', 'Bookmarks Toolbar'],
  ['menu', 'Bookmarks Menu'],
  ['unfiled', 'Other Bookmarks'],
  ['mobile', 'Mobile Bookmarks'],
])

export function path(items, id) {
  const result = []
  const seen = new Set()
  while (items.get(id)?.kind === 'folder' && !seen.has(id)) {
    seen.add(id)
    result.unshift(items.get(id))
    id = items.get(id).parentId
  }
  return result
}

export function visibleItems(items, current, folder, query) {
  if (query) {
    const terms = query.split(/\s+/)
    return [...items.values()].filter((item) => {
      const text = `${item.title} ${item.url ?? ''}`.toLowerCase()
      return terms.every((term) => text.includes(term))
    })
  }
  if (current) return current.children.map((id) => items.get(id)).filter(Boolean)
  const links = [...items.values()].filter((x) => x.kind === 'bookmark')
  return folder === 'recent'
    ? links
        .filter((x) => x.dateAdded)
        .sort((a, b) => b.dateAdded - a.dateAdded)
        .slice(0, 50)
    : links
}

export function navigation(state, actions, signal) {
  // Only random handles enter session history. Search text and folder IDs stay in this session.
  const views = new Map()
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
  function entry(push) {
    const view = crypto.getRandomValues(new Uint32Array(4)).join('-')
    if (push) history.pushState({ view }, '')
    else history.replaceState({ view }, '')
    state.view = view
  }
  entry(false)
  function syncView() {
    const { items, folder, expanded, hiddenRoots } = state
    if (
      folder !== 'recent' &&
      !(folder === 'live' && state.hasZen) &&
      items.get(folder)?.kind !== 'folder'
    )
      state.folder = undefined
    for (const id of hiddenRoots)
      if (id === state.folder || items.get(id)?.children?.length) hiddenRoots.delete(id)
    for (const f of path(items, state.folder)) expanded.add(f.id)
    if (state.reveal) {
      const index = items.get(state.folder)?.children?.indexOf(state.reveal) ?? -1
      state.limit = Math.max(state.limit, index + 1)
    }
    remember()
    actions.publish()
    if (state.folder === 'live' && !state.zen && !state.zenError) void actions.loadSpaces()
  }
  function focusView(y) {
    const target = document.querySelector('#rows .revealed')
    ;(target || document.querySelector('#trail')).focus({ preventScroll: true })
    if (y !== undefined || !target) scrollTo(0, y ?? 0)
    else target.scrollIntoView({ block: 'center' })
    remember()
  }
  function go(folder, reveal) {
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
      const saved = views.get(event.state?.view)
      if (saved) state.view = event.state.view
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
  function search(query) {
    if (!state.query && query) entry(true)
    Object.assign(state, { query, limit: 100, reveal: undefined })
    syncView()
    scrollTo(0, 0)
  }
  function clearSearch() {
    search('')
    document.querySelector('#find').focus()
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
      const field = document.querySelector('#find')
      if (event.target === field) {
        if (event.key === 'Escape' && field.value) {
          event.preventDefault()
          clearSearch()
        } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
          event.preventDefault()
          const first =
            document.querySelector('#rows a,#rows button') || document.querySelector('#trail')
          first.focus()
        }
      } else if (
        event.key === '/' &&
        !event.target.matches('input, textarea, select, [contenteditable]')
      ) {
        event.preventDefault()
        field.focus()
        field.select()
      }
    },
    { signal },
  )
  function replaceTemporaryId(id, fallback) {
    for (const saved of [state, ...views.values()]) {
      if (saved.folder === state.pending) saved.folder = id ?? fallback
      if (saved.reveal === state.pending) saved.reveal = id
    }
    if (state.expanded.delete(state.pending) && id) state.expanded.add(id)
  }
  function showChange(change, preview) {
    const deleting = change.type === 'delete'
    const destination =
      (deleting && state.folder === change.id) || (change.type === 'edit' && state.query.trim())
        ? state.items.get(change.id)?.parentId
        : change.parentId
    state.items = preview.items
    state.pending = preview.id
    if (destination && (destination !== state.folder || state.query)) {
      remember()
      entry(true)
      Object.assign(state, { folder: destination, query: '', limit: 100 })
    }
    state.reveal = deleting ? undefined : preview.id
    syncView()
    const target = document.querySelector('#rows .pending')
    const focus = target || document.querySelector('#trail')
    focus.focus({ preventScroll: true })
    focus.scrollIntoView({ block: target ? 'center' : 'nearest' })
  }
  function more() {
    const start = state.limit
    state.limit += 100
    syncView()
    document.querySelector('#rows').children[start]?.querySelector('a,button')?.focus()
  }
  return { go, search, clearSearch, more, syncView, replaceTemporaryId, showChange }
}
