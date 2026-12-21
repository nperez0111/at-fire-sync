import { zenChanges, zenLibrary } from '../zen-source.ts'
import type {
  Feedback,
  Item,
  LibraryActions,
  LibrarySource,
  LibraryState,
  ZenSnapshot,
} from './controller.ts'
import type { transfers } from './transfers.ts'

export function displaySpaces(
  state: LibraryState,
  view: NonNullable<LibraryState['zen']>,
  select: boolean,
) {
  state.zen = view
  if (select && !view.spaces.some((space) => space.id === state.zenId))
    state.zenId = view.spaces[0]?.id
}

export function spaceLoader(
  state: LibraryState,
  publish: () => void,
  loadZen: LibrarySource['loadZen'],
  signal: AbortSignal,
) {
  let loading: Promise<void> | undefined
  let snapshot: ZenSnapshot | undefined
  function clearSpaces() {
    snapshot = state.zen = undefined
  }
  signal.addEventListener('abort', clearSpaces, { once: true })
  function install(next: ZenSnapshot) {
    snapshot = next
    const { save: _save, ...view } = next
    displaySpaces(state, view, state.folder === 'live')
  }
  function loadSpaces() {
    if (signal.aborted || state.preview) return Promise.resolve()
    if (loading) return loading
    state.zenError = ''
    state.zenProgress = undefined
    loading = loadZen((loaded, total) => {
      if (signal.aborted) return
      state.zenProgress = { loaded, total }
      publish()
    })
      .then((next) => {
        if (signal.aborted) return
        install(next)
      })
      .catch((error) => {
        if (signal.aborted) return
        if (state.zenOnly && !state.ready) throw error
        clearSpaces()
        state.zenError = 'Couldn’t load your synced Zen tabs.'
      })
      .finally(() => {
        loading = undefined
        publish()
      })
    publish()
    return loading
  }
  // Optimistic projections have their own record map and no write authority.
  function current() {
    return state.zen?.records === snapshot?.records ? snapshot : undefined
  }
  return { loadSpaces, clearSpaces, current, install }
}

type ZenDependencies = Feedback &
  Pick<LibraryActions, 'show' | 'go'> &
  Omit<ReturnType<typeof spaceLoader>, 'install'> &
  Pick<ReturnType<typeof transfers>, 'verifiedPin'> & {
    syncView(): void
    removePinnedBookmark(id: string, destination: string): Promise<void>
  }
export function zenActions(state: LibraryState, actions: ZenDependencies, signal: AbortSignal) {
  const { loadSpaces } = actions
  function preview(before: ZenSnapshot, changes: ReturnType<typeof zenChanges>, parent?: string) {
    const records = new Map(before.records)
    for (const row of changes) records.set(row.id, row)
    state.zen = zenLibrary(records)
    if (!parent) return actions.publish()
    type Parent = {
      id: string
      kind: string
      data: { workspaceUuid?: string; parentFolderId?: string }
    }
    const get = (id: string) => records.get(id) as Parent | undefined
    let current = get(parent)
    if (!current) throw Error('Missing Zen destination')
    state.zenId = current.kind === 'space' ? current.id : current.data.workspaceUuid
    const seen = new Set<string>()
    while (current?.kind === 'folder' && !seen.has(current.id)) {
      seen.add(current.id)
      state.zenExpanded.add(current.id)
      current = current.data.parentFolderId ? get(current.data.parentFolderId) : undefined
    }
    if (state.demo || state.zenOnly) actions.go('live')
    else actions.publish()
  }
  async function saveZen(op: Parameters<typeof zenChanges>[1], deleteBookmark?: string) {
    const previousView = state.zen
    const before = actions.current()
    if (
      state.preview ||
      state.busy ||
      signal.aborted ||
      !before ||
      before.unreadable ||
      (deleteBookmark && state.stale)
    )
      return
    actions.begin('Saving…', true)
    const parent = op.type === 'close' ? undefined : op.parent
    const destination = before.destinations.find((d) => d.id === parent)?.label
    let message = 'Not saved. Refresh and check your Zen tabs.'
    let committed = false
    let pin: ReturnType<typeof zenChanges>[number] | undefined
    try {
      const changes = zenChanges(before.records, op)
      if (op.type === 'add') pin = changes[0]
      preview(before, changes, parent)
      const result = await before.save(changes)
      signal.throwIfAborted()
      committed = result.status === 'committed'
      if (!committed)
        message =
          result.status === 'unknown'
            ? 'Save unconfirmed. Check Zen before trying again.'
            : 'Zen changed. Review the latest tabs before trying again.'
      else if (op.type === 'add')
        message = destination ? `Pinned in Zen: ${destination}.` : 'Pinned in Zen.'
      else if (op.type === 'move')
        message = destination ? `Tab moved to ${destination}.` : 'Tab moved.'
      else message = 'Tab closed.'
    } catch {
      if (signal.aborted) return
    }
    if (!committed) state.zen = previousView
    await loadSpaces()
    if (signal.aborted) return
    if (committed && deleteBookmark && op.type === 'add') {
      if (actions.verifiedPin(deleteBookmark, op, pin))
        return actions.removePinnedBookmark(deleteBookmark, destination ?? 'Zen')
      actions.finish(
        'Zen accepted the pin, but we couldn’t verify the tab. Your bookmark was kept. Check Zen before trying again.',
        false,
      )
    } else actions.finish(message, committed)
    actions.syncView()
  }
  return {
    saveZen,
    expandZen(id: string, open: boolean) {
      if (open) state.zenExpanded.add(id)
      else state.zenExpanded.delete(id)
    },
    sendToZen(item: Item) {
      if (state.preview || signal.aborted) return
      if (!state.demo) actions.clearSpaces()
      if (!state.zen) void loadSpaces()
      actions.show('zen', 'Send to Zen', { item })
    },
  }
}
