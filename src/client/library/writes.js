import { nextTick } from 'vue'
import { bookmarkDisplay } from '../bookmark-links.ts'
import { previewChange, writeChange } from '../library-change.ts'
import { focusRow, roots } from './navigation.ts'

function index(rows) {
  const items = new Map()
  for (const { id, value } of rows) {
    if (value.kind === 'deleted' || value.kind === 'unsupported') continue
    items.set(id, {
      ...value,
      id,
      savedTitle: value.title,
      ...(value.kind === 'bookmark'
        ? bookmarkDisplay(value.title, value.url)
        : {
            title:
              roots.get(id) ??
              (value.title?.trim() ||
                (value.kind === 'separator' ? 'Separator' : 'Untitled folder')),
          }),
    })
  }
  return items
}

function failure(change, status) {
  if (change.pinned) return 'Pinned in Zen. Check whether the original bookmark was removed.'
  if (status === 'conflict')
    return 'Not saved. Sync changed. Review the latest version before trying again.'
  if (status === 'unknown') return 'Save unconfirmed. Check the folder before trying again.'
  return 'Not saved. Check the item and folder, then try again.'
}

export function bookmarkActions(state, actions, source, signal) {
  let api
  signal.addEventListener('abort', () => {
    api = undefined
  })
  async function reload(change, draft) {
    if (state.busy || signal.aborted || (change && state.stale)) return
    const { folder, query, limit, reveal, items: before } = state
    let previewView = state.view
    let committed
    let message = draft && !change ? 'Refreshed. Review your changes before saving.' : ''
    actions.begin(
      change ? 'Saving…' : folder === 'live' ? 'Refreshing tabs…' : 'Loading bookmarks…',
      !!change,
    )
    try {
      if (change) {
        let result
        try {
          actions.showChange(change, previewChange(before, change))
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
          if (change.closeTab) message = await actions.closeAfterSave(change.closeTab)
          if (change.pinned) message = 'Pinned in Zen and removed from bookmarks.'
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
      const snapshot = await source.load()
      signal.throwIfAborted()
      state.items = index(snapshot.rows)
      api = snapshot.api
      state.hasZen = snapshot.hasZen
      if (!change) {
        state.zenError = ''
        if (state.folder === 'live' && state.hasZen) await actions.loadSpaces()
        else state.zen = undefined
        signal.throwIfAborted()
      }
      const count = snapshot.unreadable
      state.stale = count > 0
      if (state.stale)
        message =
          `${message} Couldn’t read ${count} ${count === 1 ? 'record' : 'records'}. You can browse, but editing is off until a refresh loads everything.`.trim()
    } catch (error) {
      if (signal.aborted) return
      if (!api) throw error
      state.stale = true
      if (committed && change.type === 'add')
        state.items = previewChange(before, change, committed).items
      message =
        `${change ? message : ''} Couldn’t load the latest bookmarks. Refresh before editing.`.trim()
    }
    if (committed && change.type === 'add') actions.replaceTemporaryId(committed)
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
  return { reload }
}
