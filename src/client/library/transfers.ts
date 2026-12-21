import { zenChanges } from '../zen-source.ts'
import type { LibraryState, ZenSnapshot } from './controller.ts'

type Pin = Extract<Parameters<typeof zenChanges>[1], { type: 'add' }>
type RecordData = { id: string; kind: string; deleted?: boolean; data?: Record<string, unknown> }

// Each transfer has two independent receipts. Never replay the first write
// to recover from an uncertain or rejected removal.
export function transfers(
  state: LibraryState,
  spaces: { current(): ZenSnapshot | undefined; loadSpaces(): Promise<void> },
  signal: AbortSignal,
) {
  function prepareClose(id: string) {
    // Keep the tab revision the user saw, even if a refresh finishes mid-save.
    const before = spaces.current()
    return async (destination: string) => {
      let closed = false
      if (before && !signal.aborted) {
        try {
          const result = await before.save(zenChanges(before.records, { type: 'close', id }))
          closed = result.status === 'committed'
        } catch {
          // The bookmark is already saved.
        }
      }
      if (!signal.aborted) await spaces.loadSpaces()
      return {
        closed,
        message: closed
          ? `Saved to ${destination}. Tab closed.`
          : `Saved to ${destination}. Couldn’t confirm the tab closed. Check Zen Spaces.`,
      }
    }
  }

  // Another device may already have changed the pin. Verify the fresh tab
  // and explicit parent membership before removing the original bookmark.
  function verifiedPin(
    bookmark: string,
    op: Pin,
    expected?: ReturnType<typeof zenChanges>[number],
  ) {
    const zen = spaces.current()
    if (
      signal.aborted ||
      state.stale ||
      state.items.get(bookmark)?.url !== op.url ||
      !zen ||
      zen.unreadable ||
      !expected ||
      !('data' in expected)
    )
      return false
    const { id, data } = expected
    const tab = zen.records.get(id) as RecordData | undefined
    const target = zen.records.get(op.parent) as RecordData | undefined
    return (
      tab?.kind === 'tab' &&
      !tab.deleted &&
      tab.id === id &&
      tab.data?.tabId === id &&
      tab.data.url === op.url &&
      tab.data.pinned === true &&
      tab.data.workspaceUuid === data.workspaceUuid &&
      tab.data.folderId === data.folderId &&
      target?.id === op.parent &&
      !target.deleted &&
      (data.folderId
        ? target.kind === 'folder' && target.data?.workspaceUuid === data.workspaceUuid
        : target.kind === 'space') &&
      Array.isArray(target.data?.children) &&
      target.data.children.includes(id) &&
      zen.destinations.some((destination) => destination.id === op.parent)
    )
  }
  return { prepareClose, verifiedPin }
}
