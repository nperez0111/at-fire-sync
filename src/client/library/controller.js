import { navigation } from './navigation.js'
import { bookmarkActions } from './writes.js'
import { zenActions } from './spaces.js'

export function controller(source, signal, update) {
  const compact = matchMedia('(max-width: 780px)')
  const state = {
    items: new Map(),
    expanded: new Set(),
    hiddenRoots: new Set(),
    zenExpanded: new Set(),
    query: '',
    limit: 100,
    compact: compact.matches,
    demo: source.demo,
  }
  let timer,
    copyTimer,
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
  function show(type, title, options = {}) {
    if (signal.aborted) return
    state.overlay = { type, title, ...options, key: ++serial }
    publish()
  }
  function popup(trigger, title, options) {
    if (state.overlay?.trigger === trigger) return close()
    trigger.focus({ preventScroll: true })
    show(state.compact ? 'sheet' : 'menu', title, { trigger, ...options })
  }
  function editor(kind, item, move = false, draft) {
    if (state.busy || (state.stale && !draft)) return
    const link = kind === 'bookmark' && (!item || !!item.link)
    const title = move
      ? `Move ${item.title}`
      : `${item ? (link ? 'Edit' : 'Rename') : 'New'} ${item?.bookmarklet ? 'bookmarklet' : kind}`
    show('editor', title, { kind, item, move, draft, link })
  }
  function review(draft) {
    const item = state.items.get(draft.item?.id)
    const compatible = item && item.kind === draft.kind && !!item.link === !!draft.item.link
    editor(draft.kind, compatible ? item : draft.item, draft.move, draft)
  }
  function begin(message, saving) {
    clearTimeout(timer)
    clearTimeout(copyTimer)
    Object.assign(state, {
      busy: true,
      overlay: undefined,
      recent: undefined,
      draft: undefined,
      status: message,
      feedback: saving ? 'saving' : '',
      copied: '',
    })
    publish()
  }
  function finish(status, saved, recent) {
    Object.assign(state, { busy: false, status, recent, feedback: saved ? 'saved' : '' })
    if (state.overlay?.trigger) state.overlay = undefined
    if (saved)
      timer = setTimeout(() => {
        Object.assign(state, { recent: undefined, status: '', feedback: '' })
        publish()
      }, 2600)
  }
  async function copy(item) {
    close()
    const previous = state.status
    try {
      await navigator.clipboard.writeText(item.url)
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
  const actions = {
    publish,
    close,
    show,
    popup,
    editor,
    review,
    begin,
    finish,
    copy,
    toggle(id) {
      if (!state.expanded.delete(id)) state.expanded.add(id)
      publish()
    },
    restore() {
      state.hiddenRoots.clear()
      publish()
    },
    hide(id) {
      state.hiddenRoots.add(id)
      actions.go()
    },
    progress(status) {
      state.status = status
      publish()
    },
  }
  Object.assign(
    actions,
    navigation(state, actions, signal),
    bookmarkActions(state, actions, source, signal),
    zenActions(state, actions, source, signal),
  )
  return actions
}
