import { zenChanges, zenLibrary } from '../zen-source.ts'

export function zenActions(state, actions, source, signal) {
  let loading
  function loadSpaces() {
    if (loading) return loading
    state.zenError = ''
    state.zenProgress = undefined
    loading = source
      .loadZen((loaded, total) => {
        if (signal.aborted) return
        state.zenProgress = { loaded, total }
        actions.publish()
      })
      .then((next) => {
        if (signal.aborted) return
        state.zen = next
        if (state.folder === 'live' && !next.spaces.some((space) => space.id === state.zenId))
          state.zenId = next.spaces[0]?.id
      })
      .catch(() => {
        if (signal.aborted) return
        state.zen = undefined
        state.zenError = 'Couldn’t load your synced Zen tabs.'
      })
      .finally(() => {
        loading = undefined
        actions.publish()
      })
    actions.publish()
    return loading
  }
  async function closeAfterSave(id) {
    let message = 'Bookmark saved. Couldn’t confirm the tab closed. Check Live tabs.'
    try {
      const result = await state.zen.save(zenChanges(state.zen.records, { type: 'close', id }))
      if (result.status === 'committed') message = 'Bookmark saved and tab closed.'
    } catch {
      // Do not replay a successful bookmark write if closing the tab fails.
    }
    signal.throwIfAborted()
    await loadSpaces()
    return message
  }
  function preview(before, changes, parent) {
    const records = new Map(before.records)
    for (const row of changes) records.set(row.id, row)
    state.zen = zenLibrary(records)
    if (!parent) return actions.publish()
    let current = records.get(parent)
    state.zenId = current.kind === 'space' ? current.id : current.data.workspaceUuid
    const seen = new Set()
    while (current?.kind === 'folder' && !seen.has(current.id)) {
      seen.add(current.id)
      state.zenExpanded.add(current.id)
      current = records.get(current.data.parentFolderId)
    }
    actions.go('live')
  }
  async function saveZen(op, deleteBookmark) {
    const before = state.zen
    if (
      state.busy ||
      signal.aborted ||
      !before ||
      before.unreadable ||
      (deleteBookmark && state.stale)
    )
      return
    actions.begin('Saving…', true)
    let message = 'Not saved. Refresh and check your Zen tabs.'
    let committed = false
    try {
      const changes = zenChanges(before.records, op)
      preview(before, changes, op.parent)
      const result = await before.save(changes)
      signal.throwIfAborted()
      committed = result.status === 'committed'
      message = committed
        ? op.type === 'add'
          ? 'Pinned in Zen.'
          : op.type === 'move'
            ? 'Tab moved.'
            : 'Tab closed.'
        : result.status === 'unknown'
          ? 'Save unconfirmed. Check Zen before trying again.'
          : 'Zen changed. Review the latest tabs before trying again.'
    } catch {
      if (signal.aborted) return
    }
    if (!committed) state.zen = before
    await loadSpaces()
    if (signal.aborted) return
    if (committed && deleteBookmark) {
      state.busy = false
      return actions.reload({ type: 'delete', id: deleteBookmark, pinned: true })
    }
    actions.finish(message, committed)
    actions.syncView()
  }
  return {
    loadSpaces,
    closeAfterSave,
    saveZen,
    selectSpace(id) {
      state.zenId = id
      state.query = ''
      actions.syncView()
    },
    expandZen(id, open) {
      if (open) state.zenExpanded.add(id)
      else state.zenExpanded.delete(id)
    },
    sendToZen(item) {
      if (!state.zen) void loadSpaces()
      actions.show('zen', 'Send to Zen', { item })
    },
  }
}
