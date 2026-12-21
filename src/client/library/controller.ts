import { navigation, type ViewHistory } from './navigation.ts'
import { bookmarkActions, index } from './writes.ts'
import { zenActions, spaceLoader } from './spaces.ts'
import { transfers } from './transfers.ts'
import type { LibraryPreview } from './preview.ts'
import type { Bookmark, BookmarkWrites, Row, WriteResult } from '../../../packages/client/index.ts'
import type { LibraryItem, previewChange } from '../library-change.ts'
import type { zenLibrary, zenChanges } from '../zen-source.ts'

type Progress = (loaded: number, total?: number) => void
export type BookmarkRows = Iterable<Pick<Row<Bookmark>, 'id' | 'value'>>
export type ZenSnapshot = ReturnType<typeof zenLibrary> & {
  save(changes: ReturnType<typeof zenChanges>): Promise<WriteResult>
}
export interface LibrarySource {
  editing?(): void
  demo?: boolean
  zenOnly?: boolean
  open(): Promise<BookmarkWrites>
  load(progress: Progress): Promise<{
    api: BookmarkWrites
    rows: BookmarkRows
    unreadable: number
    hasZen: boolean
  }>
  loadZen(progress: Progress): Promise<ZenSnapshot>
}

export interface Item {
  id: string
  kind: string
  title?: string
  label?: string
  savedTitle?: string
  url?: string
  link?: URL
  detail?: string
  bookmarklet?: boolean
  parentId?: string
  dateAdded?: number
  children?: readonly string[]
}
export type BookmarkItem = LibraryItem & Item & { title: string }
export interface Draft {
  item?: BookmarkItem
  kind: string
  move: boolean
  title?: string
  url?: string
  parentId?: string
  unconfirmed?: boolean
}
export interface Overlay {
  key: number
  type: string
  title: string
  trigger?: HTMLElement
  item?: Item
  link?: boolean
  kind?: string
  move?: boolean
  draft?: Draft
  create?: boolean
  tab?: boolean
  from?: string
  parent?: string
  canEdit?: boolean
}
export interface Location {
  folder?: string
  query: string
  limit: number
  reveal?: string
}
export interface LibraryState extends Location {
  items: Map<string, BookmarkItem>
  foldersOpen: boolean
  expanded: Set<string>
  hiddenRoots: Set<string>
  zenExpanded: Set<string>
  compact: boolean
  demo?: boolean
  view: string
  zenOnly?: boolean
  loadingFolders?: boolean
  folderError?: string
  busy?: boolean
  preview?: boolean
  ready?: boolean
  stale?: boolean
  copied?: string
  status?: string
  feedback?: string
  pending?: string
  draft?: Draft
  overlay?: Overlay
  hasZen?: boolean
  zen?: ReturnType<typeof zenLibrary>
  zenError?: string
  zenProgress?: { loaded: number; total?: number }
  zenId?: string
}
type Edit = Parameters<typeof previewChange>[1]
export type Change =
  | (Extract<Edit, { type: 'add' }> & { closeTab?: string; fromZen?: boolean })
  | (Extract<Edit, { type: 'delete' }> & { pinnedIn?: string })
  | Extract<Edit, { type: 'edit' | 'move' }>
export interface Feedback {
  publish(): void
  begin(message: string, saving: boolean): void
  finish(status: string, saved: boolean): void
}
export interface LibraryActions {
  restoreScroll(): void
  close(): void
  show(type: string, title: string, options?: Partial<Overlay>): void
  popup(trigger: HTMLElement, title: string, options: Partial<Overlay>): void
  editor(kind: string, item?: BookmarkItem, move?: boolean, draft?: Draft): void
  review(draft: Draft): void
  copy(item: Item): Promise<void>
  toggleFolders(): void
  toggle(id: string): void
  hide(id: string): void
  restore(): void
  reload(change?: Change, draft?: Draft): Promise<void>
  go(folder?: string, reveal?: string): void
  more(): void
  search(query: string): void
  clearSearch(): void
  loadSpaces(): Promise<void>
  loadDestinations(): Promise<void>
  sendToZen(item: Item): void
  saveZen(op: Parameters<typeof zenChanges>[1], remove?: string): Promise<void>
  selectSpace(id: string): void
  expandZen(id: string, open: boolean): void
}
export type LibraryView = { state: LibraryState; actions: LibraryActions }
export function controller(
  source: LibrarySource,
  signal: AbortSignal,
  update: (view: LibraryView) => void,
  views?: ViewHistory,
  initial?: LibraryPreview,
) {
  const compact = matchMedia('(max-width: 780px)')
  const state: LibraryState = {
    view: '',
    items: initial && 'rows' in initial ? index(initial.rows) : new Map(),
    foldersOpen: false,
    expanded: new Set(),
    hiddenRoots: new Set(),
    zenExpanded: new Set(),
    query: '',
    limit: 100,
    compact: compact.matches,
    demo: source.demo,
    zenOnly: source.zenOnly,
    folder: source.zenOnly ? 'live' : undefined,
    hasZen: source.zenOnly,
    ...(initial && { ready: true, preview: true, busy: true }),
  }
  let timer: ReturnType<typeof setTimeout> | undefined,
    copyTimer: ReturnType<typeof setTimeout> | undefined,
    serial = 0
  function publish() {
    if (!signal.aborted) update({ state: { ...state }, actions })
  }
  function close() {
    const trigger = state.overlay?.trigger
    state.overlay = undefined
    publish()
    if (trigger?.isConnected) trigger.focus({ preventScroll: true })
  }
  function show(type: string, title: string, options: Partial<Overlay> = {}) {
    if (signal.aborted || (state.preview && type !== 'folders')) return
    state.overlay = { ...options, type, title, key: ++serial }
    publish()
  }
  function popup(trigger: HTMLElement, title: string, options: Partial<Overlay>) {
    if (state.preview || signal.aborted) return
    if (state.overlay?.trigger === trigger) return close()
    trigger.focus({ preventScroll: true })
    show(state.compact ? 'sheet' : 'menu', title, { trigger, ...options })
  }
  function editor(kind: string, item?: BookmarkItem, move = false, draft?: Draft) {
    if (state.busy || (state.stale && !draft)) return
    const link = kind === 'bookmark' && (!item || !!item.link)
    const title = move
      ? `Move ${item?.title}`
      : `${item ? (link ? 'Edit' : 'Rename') : 'New'} ${item?.bookmarklet ? 'bookmarklet' : kind}`
    show('editor', title, { kind, item, move, draft, link })
  }
  function review(draft: Draft) {
    const item = draft.item && state.items.get(draft.item.id)
    const compatible = item && item.kind === draft.kind && !!item.link === !!draft.item?.link
    editor(draft.kind, compatible ? item : draft.item, draft.move, draft)
  }
  function begin(message: string, saving: boolean) {
    if (saving) source.editing?.()
    clearTimeout(timer)
    clearTimeout(copyTimer)
    Object.assign(state, {
      busy: true,
      overlay: undefined,
      draft: undefined,
      status: message,
      feedback: saving ? 'saving' : '',
      copied: '',
    })
    publish()
  }
  function finish(status: string, saved: boolean) {
    Object.assign(state, { busy: false, status, feedback: saved ? 'saved' : '' })
    if (state.overlay?.trigger) state.overlay = undefined
    if (saved)
      timer = setTimeout(() => {
        Object.assign(state, { status: '', feedback: '' })
        publish()
      }, 2600)
  }
  async function copy(item: Item) {
    if (state.preview || signal.aborted) return
    close()
    const previous = state.status
    try {
      await navigator.clipboard.writeText(item.url!)
      if (signal.aborted || state.busy || state.draft || state.status !== previous) return
      state.copied = item.bookmarklet ? 'Code copied.' : 'URL copied.'
      publish()
      clearTimeout(copyTimer)
      copyTimer = setTimeout(() => {
        state.copied = ''
        publish()
      }, 2500)
    } catch {
      if (!state.overlay) show('copy', item.bookmarklet ? 'Bookmarklet code' : 'Copy URL', { item })
    }
  }
  compact.addEventListener(
    'change',
    () => {
      state.compact = compact.matches
      if (state.overlay?.trigger) close()
      else publish()
    },
    { signal },
  )
  signal.addEventListener('abort', () => {
    clearTimeout(timer)
    clearTimeout(copyTimer)
    state.items.clear()
    state.expanded.clear()
    state.hiddenRoots.clear()
    state.zenExpanded.clear()
    state.draft = state.overlay = undefined
    state.query = ''
  })
  const spaces = spaceLoader(state, publish, source.loadZen, signal)
  const { syncView, showChange, replaceTemporaryId, ...nav } = navigation(
    state,
    { publish, loadSpaces: spaces.loadSpaces },
    signal,
    views,
  )
  const { prepareClose, verifiedPin } = transfers(state, spaces, signal)
  const shared = {
    publish,
    begin,
    finish,
    syncView,
    loadSpaces: spaces.loadSpaces,
    clearSpaces: spaces.clearSpaces,
  }
  const bookmarks = bookmarkActions(
    state,
    { ...shared, review, showChange, replaceTemporaryId, prepareClose },
    source,
    signal,
  )
  const zen = zenActions(
    state,
    {
      ...shared,
      show,
      go: nav.go,
      current: spaces.current,
      verifiedPin,
      removePinnedBookmark: bookmarks.removePinnedBookmark,
    },
    signal,
  )
  const actions: LibraryActions = {
    ...nav,
    reload: bookmarks.reload,
    loadDestinations: bookmarks.loadDestinations,
    loadSpaces: spaces.loadSpaces,
    ...zen,
    close,
    show,
    popup,
    editor,
    review,
    copy,
    toggleFolders() {
      state.foldersOpen = !state.foldersOpen
      if (state.foldersOpen) state.expanded.clear()
      publish()
    },
    toggle(id: string) {
      if (!state.expanded.delete(id)) state.expanded.add(id)
      publish()
    },
    restore() {
      state.hiddenRoots.clear()
      publish()
    },
    hide(id: string) {
      state.hiddenRoots.add(id)
      nav.go(state.demo ? undefined : 'root')
    },
  }
  if (initial) {
    if ('zen' in initial) {
      state.zen = initial.zen
      if (!initial.zen.spaces.some((space) => space.id === state.zenId))
        state.zenId = initial.zen.spaces[0]?.id
    }
    syncView()
  }
  // Keep the promotion capability private to the session. A published view
  // only receives navigation and the guarded user actions above.
  async function preparePromotion() {
    const data = state.zenOnly
      ? { zen: await source.loadZen(() => {}) }
      : { bookmarks: await source.load(() => {}) }
    signal.throwIfAborted()
    // Consume the live scan inside the open/error boundary, before verification.
    const items = data.bookmarks && index(data.bookmarks.rows)
    return () => {
      if (signal.aborted || !state.preview) return
      if (data.zen) spaces.install(data.zen)
      else state.status = bookmarks.install(data.bookmarks, items)
      state.preview = state.busy = false
      syncView()
    }
  }
  return { ...actions, preparePromotion }
}
