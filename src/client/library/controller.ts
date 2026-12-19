import { navigation } from './navigation.ts'
import { bookmarkActions } from './writes.js'
import { zenActions } from './spaces.js'
import type { previewChange } from '../library-change.ts'
import type { zenLibrary, zenChanges } from '../zen-source.ts'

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
  children?: string[]
}
export interface BookmarkItem extends Item {
  title: string
}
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
  expanded: Set<string>
  hiddenRoots: Set<string>
  zenExpanded: Set<string>
  compact: boolean
  demo?: boolean
  view: string
  opening?: boolean
  busy?: boolean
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
export type Change = Parameters<typeof previewChange>[1] & { closeTab?: string }
export interface LibraryActions {
  publish(): void
  close(): void
  show(type: string, title: string, options?: Partial<Overlay>): void
  popup(trigger: HTMLElement, title: string, options: Partial<Overlay>): void
  editor(kind: string, item?: BookmarkItem, move?: boolean, draft?: Draft): void
  review(draft: Draft): void
  begin(message: string, saving: boolean): void
  finish(status: string, saved: boolean): void
  copy(item: Item): void
  toggle(id: string): void
  hide(id: string): void
  restore(): void
  progress(status: string): void
  reload(change?: Change, draft?: Draft): Promise<void>
  go(folder?: string, reveal?: string): void
  more(): void
  search(query: string): void
  clearSearch(): void
  loadSpaces(): Promise<void>
  sendToZen(item: Item): void
  saveZen(op: Parameters<typeof zenChanges>[1], remove?: string): Promise<void>
  selectSpace(id: string): void
  expandZen(id: string, open: boolean): void
}
export type LibraryView = { state: LibraryState; actions: LibraryActions }
export function controller(
  source: { demo?: boolean },
  signal: AbortSignal,
  update: (view: LibraryView) => void,
) {
  const compact = matchMedia('(max-width: 780px)')
  const state: LibraryState = {
    view: '',
    items: new Map(),
    expanded: new Set(),
    hiddenRoots: new Set(),
    zenExpanded: new Set(),
    query: '',
    limit: 100,
    compact: compact.matches,
    demo: source.demo,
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
    if (signal.aborted) return
    state.overlay = { type, title, ...options, key: ++serial }
    publish()
  }
  function popup(trigger: HTMLElement, title: string, options: Partial<Overlay>) {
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
    state.zen = state.draft = state.overlay = undefined
    state.query = ''
  })
  const core = {
    publish,
    close,
    show,
    popup,
    editor,
    review,
    begin,
    finish,
    copy,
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
      actions.go()
    },
    progress(status: string) {
      state.status = status
      publish()
    },
  }
  // Each group closes over the same object. Handlers only run after wiring.
  const actions: LibraryActions = Object.assign(
    core,
    navigation(state, core, signal),
    bookmarkActions(state, core, source, signal),
    zenActions(state, core, source, signal),
  )
  return actions
}
