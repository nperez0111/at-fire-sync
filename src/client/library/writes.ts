import { nextTick } from 'vue'
import { bookmarkDisplay } from '../bookmark-links.ts'
import { previewChange, writeChange } from '../library-change.ts'
import { focusRow, roots, type navigation } from './navigation.ts'
import type { BookmarkWrites, WriteResult } from '../../../packages/client/index.ts'
import type {
  BookmarkItem,
  BookmarkRows,
  Change,
  Draft,
  Feedback,
  LibraryActions,
  LibrarySource,
  LibraryState,
} from './controller.ts'
import type { spaceLoader } from './spaces.ts'
import type { transfers } from './transfers.ts'

export function index(rows: BookmarkRows, foldersOnly = false) {
  const items = new Map<string, BookmarkItem>()
  for (const { id, value } of rows) {
    if (foldersOnly && value.kind !== 'folder') continue
    if (value.kind === 'deleted' || value.kind === 'unsupported') continue
    if (value.kind === 'bookmark')
      items.set(id, {
        ...value,
        id,
        savedTitle: value.title,
        ...bookmarkDisplay(value.title, value.url),
      })
    else {
      const savedTitle = value.kind === 'folder' ? value.title : undefined
      const title =
        roots.get(id) ??
        (savedTitle?.trim() || (value.kind === 'separator' ? 'Separator' : 'Untitled folder'))
      items.set(id, { ...value, id, savedTitle, title })
    }
  }
  return items
}

function failure(change: Change, status: WriteResult['status'] | 'rejected') {
  if (change.type === 'delete' && change.pinnedIn)
    return `Pinned in ${change.pinnedIn}. Check whether the original bookmark was removed.`
  if (status === 'conflict')
    return 'Not saved. Sync changed. Review the latest version before trying again.'
  if (status === 'unknown') return 'Save unconfirmed. Check the folder before trying again.'
  return 'Not saved. Check the item and folder, then try again.'
}

type BookmarkDependencies = Feedback &
  Pick<LibraryActions, 'review'> &
  Pick<ReturnType<typeof navigation>, 'syncView' | 'showChange' | 'replaceTemporaryId'> &
  Pick<ReturnType<typeof spaceLoader>, 'loadSpaces' | 'clearSpaces'> &
  Pick<ReturnType<typeof transfers>, 'prepareClose'>

// Previews preserve display titles on existing separators and only create
// titled bookmarks or folders.
function preview(before: LibraryState['items'], change: Change, id?: string) {
  const next = previewChange(before, change, id)
  return { id: next.id, items: next.items as LibraryState['items'] }
}

export function bookmarkActions(
  state: LibraryState,
  actions: BookmarkDependencies,
  source: Pick<LibrarySource, 'load' | 'open'>,
  signal: AbortSignal,
) {
  let api: BookmarkWrites | undefined
  function install(
    snapshot: Awaited<ReturnType<LibrarySource['load']>>,
    items = index(snapshot.rows),
  ) {
    state.items = items
    api = snapshot.api
    state.hasZen = snapshot.hasZen
    const count = snapshot.unreadable
    state.stale = count > 0
    return count
      ? `Couldn’t read ${count} ${count === 1 ? 'record' : 'records'}. You can browse, but editing is off until a refresh loads everything.`
      : ''
  }
  function progress(loaded: number, total?: number) {
    if (signal.aborted || state.zenOnly) return
    state.status = `Loading bookmarks… ${loaded.toLocaleString()}${total ? ` of ${total.toLocaleString()}` : ''}`
    actions.publish()
  }
  signal.addEventListener('abort', () => {
    api = undefined
  })
  async function loadDestinations() {
    if (!state.zenOnly || state.preview || state.busy || state.loadingFolders || signal.aborted)
      return
    state.loadingFolders = true
    state.folderError = ''
    api = undefined
    state.items = new Map()
    actions.publish()
    try {
      const snapshot = await source.load(progress)
      signal.throwIfAborted()
      if (snapshot.unreadable)
        state.folderError = 'Some bookmarks couldn’t be read. Try again before saving.'
      else {
        state.items = index(snapshot.rows, true)
        if (!state.items.size)
          state.folderError = 'No bookmark folders yet. Sync bookmarks in Firefox, then try again.'
        else api = snapshot.api
      }
    } catch {
      if (signal.aborted) return
      state.folderError = 'Couldn’t load your bookmark folders. Try again.'
    }
    state.loadingFolders = false
    actions.publish()
  }
  // The Zen page stays on the current space even after a bookmark is saved.
  // Closing a tab uses the original spaces revision, only after a confirmed save.
  async function reloadZen(change?: Change) {
    if (!change) {
      actions.begin('Refreshing tabs…', false)
      await actions.loadSpaces()
      if (signal.aborted) return
      state.ready = true
      actions.finish('', false)
      return actions.syncView()
    }
    if (!api || change.type !== 'add') return
    const folder = state.items.get(change.parentId)
    if (folder?.kind !== 'folder') return
    const destination = folder.title
    const closeTab = change.closeTab ? actions.prepareClose(change.closeTab) : undefined
    actions.begin('Saving…', true)
    let result: WriteResult | { status: 'rejected' }
    try {
      result = await writeChange(api, source.open, change)
    } catch {
      result = { status: 'rejected' }
    }
    if (signal.aborted) return
    api = undefined
    state.items = new Map()
    const saved = result.status === 'committed'
    const close = saved && closeTab ? await closeTab(destination) : undefined
    if (signal.aborted) return
    actions.finish(
      close?.message ?? (saved ? `Saved to ${destination}.` : failure(change, result.status)),
      (saved && !change.closeTab) || !!close?.closed,
    )
    actions.publish()
  }
  async function reload(change?: Change, draft?: Draft) {
    if (state.preview || state.busy || signal.aborted || (change && state.stale)) return
    if (state.zenOnly) return reloadZen(change)
    return reloadBookmarks(change, draft)
  }
  async function reloadBookmarks(change?: Change, draft?: Draft) {
    const closeTab =
      change?.type === 'add' && change.fromZen && change.closeTab
        ? actions.prepareClose(change.closeTab)
        : undefined
    const { folder, query, limit, reveal, items: before } = state
    let previewView = state.view
    let committed: string | undefined
    let message = draft && !change ? 'Refreshed. Review your changes before saving.' : ''
    actions.begin(
      change ? 'Saving…' : folder === 'live' ? 'Refreshing tabs…' : 'Loading bookmarks…',
      !!change,
    )
    try {
      if (change) {
        let result: WriteResult | { status: 'rejected' }
        try {
          if (!api) throw Error('Missing bookmark snapshot')
          actions.showChange(change, preview(before, change))
          previewView = state.view
          result = await writeChange(api, source.open, change)
        } catch {
          // Only the SDK can distinguish a lost receipt from a definite rejection.
          result = { status: 'rejected' }
        }
        signal.throwIfAborted()
        if (result.status === 'committed') {
          committed = result.id
          draft = undefined
          message = state.demo ? 'Sample updated.' : 'Saved to Sync.'
          if (change.type === 'add' && change.fromZen) {
            const destination = before.get(change.parentId)!.title
            message = closeTab ? (await closeTab(destination)).message : `Saved to ${destination}.`
          }
          if (change.type === 'delete' && change.pinnedIn)
            message = `Pinned in ${change.pinnedIn} and removed from bookmarks.`
        } else {
          state.items = before
          if (change.type === 'add' && state.pending)
            actions.replaceTemporaryId(undefined, change.parentId)
          if (previewView === state.view && document.activeElement?.id !== 'find' && !state.query)
            Object.assign(state, { folder, query, limit, reveal })
          state.pending = undefined
          if (state.overlay?.trigger) state.overlay = undefined
          if (result.status === 'unknown' && draft) draft.unconfirmed = true
          state.status = message = failure(change, result.status)
          state.feedback = ''
          actions.syncView()
        }
      }
      signal.throwIfAborted()
      const snapshot = await source.load(progress)
      signal.throwIfAborted()
      const warning = install(snapshot)
      if (!change) {
        state.zenError = ''
        if (state.folder === 'live' && state.hasZen) await actions.loadSpaces()
        else actions.clearSpaces()
        signal.throwIfAborted()
      }
      if (warning) message = `${message} ${warning}`.trim()
    } catch (error) {
      if (signal.aborted) return
      if (!api) throw error
      state.stale = true
      if (committed && change?.type === 'add')
        state.items = preview(before, change, committed).items
      message =
        `${change ? message : ''} Couldn’t load the latest bookmarks. Refresh before editing.`.trim()
    }
    if (committed && change?.type === 'add') actions.replaceTemporaryId(committed)
    const focused = document.activeElement?.matches('.bookmark-row.pending')
    state.ready = true
    state.pending = undefined
    actions.finish(message, !!committed && !state.stale)
    const defer =
      draft &&
      (draft.unconfirmed ||
        state.view !== previewView ||
        state.overlay ||
        document.activeElement?.id === 'find')
    if (defer) state.draft = draft
    actions.syncView()
    if (focused) {
      // Saving a new item replaces the temporary keyed row in Vue's next render.
      await nextTick()
      if (signal.aborted) return
      focusRow('revealed')
    }
    if (draft && !defer) actions.review(draft)
  }
  // Continue the verified pin while retaining the busy guard and original API.
  function removePinnedBookmark(id: string, pinnedIn: string) {
    return reloadBookmarks({ type: 'delete', id, pinnedIn })
  }
  return { reload, loadDestinations, removePinnedBookmark, install }
}
