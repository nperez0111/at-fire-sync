import type { Bookmark, Row } from '../../../packages/client/types.ts'
import type { PreparedUnlock } from '../library-unlock.ts'
import type { LibraryCache } from '../library-cache.ts'
import { zenLibrary } from '../zen-source.ts'
import { previewSnapshot } from './local.ts'

export type LibraryPreview =
  | { zenOnly: false; rows: readonly Row<Bookmark>[]; unreadable: 0; hasZen: boolean }
  | { zenOnly: true; zen: ReturnType<typeof zenLibrary> }

// The caller owns authorization and must withdraw this view on failed live
// verification. Never expose a client, a save closure or mutable baseline data.
export async function previewLibrary(
  {
    root,
    cache,
    previewSignal,
  }: {
    root: PreparedUnlock['root']
    cache: Pick<LibraryCache, 'read'>
    previewSignal?: AbortSignal
  },
  signal: AbortSignal,
  zenOnly: boolean,
): Promise<LibraryPreview | undefined> {
  signal.throwIfAborted()
  if (!cache) return
  if (zenOnly) {
    const saved = await previewSnapshot(cache, root, signal, 'spaces', previewSignal)
    signal.throwIfAborted()
    if (saved && !previewSignal?.aborted)
      return { zenOnly: true, zen: zenLibrary(structuredClone(saved.rows)) }
    return
  }
  const saved = await previewSnapshot(cache, root, signal, 'bookmarks', previewSignal)
  signal.throwIfAborted()
  if (saved && !previewSignal?.aborted)
    return {
      zenOnly: false,
      rows: structuredClone([...saved.rows.values()]),
      unreadable: 0,
      hasZen: saved.hasZen,
    }
}
