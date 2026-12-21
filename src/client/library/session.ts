import { SyncConflictError } from '../../../packages/client/index.ts'
import { BookmarkReadError, bookmarkSource, openBookmarkSnapshot } from '../bookmark-source.ts'
import { LibraryAccessError, scopedOptions, type PreparedUnlock } from '../library-unlock.ts'
import { zenSource } from '../zen-source.ts'
import { controller, type LibrarySource, type LibraryView } from './controller.ts'
import type { ViewHistory } from './navigation.ts'
import type { LibraryCache } from '../library-cache.ts'
import { previewLibrary, type LibraryPreview } from './preview.ts'

export function createSession(
  options: { zenOnly?: boolean; cache?: LibraryCache },
  update: (view: LibraryView | undefined) => void,
  invalidate: (message: string) => void,
) {
  let active: AbortController | undefined
  let edited = false
  let attempt:
    | {
        owner: AbortSignal
        signal: AbortSignal
        zenOnly: boolean
        read?: LibraryCache['read']
        keyId?: string
        live?: LibrarySource
        preview?: ReturnType<typeof controller>
        promote?: () => void
        verified?: boolean
        local?: Pick<PreparedUnlock, 'root' | 'cache'>
        wait?: AbortController
        staged?: LibraryPreview
      }
    | undefined
  const bookmarksHistory: ViewHistory = new Map()
  const zenHistory: ViewHistory = new Map()
  function dispose() {
    if (attempt) {
      attempt.staged = undefined
      attempt.promote = undefined
      attempt.preview = undefined
      attempt.live = undefined
    }
    attempt = undefined
    active?.abort()
    active = undefined
    update(undefined)
  }
  function lock() {
    edited = false
    dispose()
    bookmarksHistory.clear()
    zenHistory.clear()
  }
  function demo() {
    dispose()
    active = new AbortController()
    const samples = import('../bookmark-sample.js').then(({ sample, sampleZen }) => ({
      bookmarks: sample(),
      zen: sampleZen(),
    }))
    const open = async () => (await samples).bookmarks()
    return controller(
      {
        demo: true,
        open,
        async loadZen() {
          const zen = await (await samples).zen()
          return {
            ...zen,
            async save(changes) {
              const { status, id } = await zen.save(changes)
              if (status !== 'committed') throw Error('Sample save failed')
              return { status, id }
            },
          }
        },
        async load() {
          const api = await open()
          return { api, rows: api.scan(), unreadable: 0, hasZen: true }
        },
      },
      active.signal,
      update,
    ).reload()
  }
  function source(prepared: PreparedUnlock, signal: AbortSignal, zenOnly: boolean): LibrarySource {
    const cache = prepared.cache ?? options.cache
    const bookmarks = scopedOptions(prepared, 'bookmarks', signal, invalidate)
    const zen = scopedOptions(prepared, 'zen', signal, invalidate)
    const openSnapshot = () => openBookmarkSnapshot(bookmarks, prepared.root, signal)
    // One cached reader per view, shared by refreshes and destination lookups.
    let read: ReturnType<typeof bookmarkSource> | undefined
    return {
      zenOnly,
      editing() {
        if (signal.aborted || !cache) return
        // Transfers can affect both collections. Don't show an old snapshot
        // if a mutation wins a race against optional cache persistence.
        edited = true
      },
      loadZen: zenSource(zen, prepared.root, signal, cache),
      load(progress) {
        read ??= bookmarkSource(openSnapshot, signal, progress, cache)
        return read()
      },
      open: async () => (await openSnapshot()).client.bookmarks,
    }
  }

  function begin(owner: AbortSignal) {
    owner.throwIfAborted()
    if (active) lock()
    active = new AbortController()
    // Disposing this attempt also detaches its owner from subsequent sessions.
    owner.addEventListener('abort', lock, { once: true, signal: active.signal })
    attempt = { owner, signal: active.signal, zenOnly: !!options.zenOnly }
    return attempt
  }

  async function preview(
    input: Pick<Parameters<typeof previewLibrary>[0], 'root' | 'cache'>,
    owner: AbortSignal,
    previewSignal: AbortSignal,
  ) {
    if (active || owner.aborted || previewSignal.aborted) return false
    const current = begin(owner)
    const { zenOnly, signal } = current
    // Live open can win the race with a cancelled decoder. Keep its one-shot
    // result on this same signal so the live reader won't start it again.
    current.read = input.cache.read
    current.keyId = input.root.keyId
    try {
      const saved = await previewLibrary({ ...input, previewSignal }, signal, zenOnly)
      if (
        signal.aborted ||
        current.live ||
        previewSignal.aborted ||
        !saved ||
        saved.zenOnly !== zenOnly
      )
        return false
      if (current.wait) current.staged = saved
      else showPreview(current, saved)
      return true
    } catch {
      if (!signal.aborted && !previewSignal.aborted && !current.live) dispose()
      return false
    }
  }

  function showPreview(current: ReturnType<typeof begin>, saved: LibraryPreview) {
    const { zenOnly, signal } = current
    // These delegates acquire a source only on live open. No credential or
    // write handle is needed to browse the cached rows.
    current.preview = controller(
      {
        zenOnly,
        editing: () => current.live?.editing?.(),
        open: () => current.live!.open(),
        load: (progress) => current.live!.load(progress),
        loadZen: (progress) => current.live!.loadZen(progress),
      },
      signal,
      update,
      zenOnly ? zenHistory : bookmarksHistory,
      saved,
    )
  }

  // Overlap the destination's local read with the panel's session check.
  // The slot stays hidden until that check succeeds.
  function switchView() {
    const previous = attempt
    dispose()
    const local = previous?.local
    if (!previous?.verified || !local?.cache || edited || document.hidden) return
    const wait = new AbortController()
    const result = preview(
      { root: local.root, cache: { read: local.cache.read } },
      previous.owner,
      wait.signal,
    )
    if (attempt) attempt.wait = wait
    return result
  }

  function matchingPreview(prepared: PreparedUnlock, owner: AbortSignal) {
    const current = attempt
    if (
      !current?.read ||
      current.live ||
      current.owner !== owner ||
      current.read !== prepared.cache?.read ||
      current.keyId !== prepared.root.keyId ||
      current.zenOnly !== !!options.zenOnly
    )
      return
    return current
  }

  function adopt(prepared: PreparedUnlock, owner: AbortSignal) {
    const current = matchingPreview(prepared, owner)
    if (!current?.staged || owner.aborted || document.hidden) return false
    showPreview(current, current.staged)
    current.staged = undefined
    return true
  }

  function confirm() {
    const current = attempt
    if (!current?.live || current.verified || (current.preview && !current.promote)) return
    current.verified = true
    current.promote?.()
    current.promote = undefined
  }

  async function open(prepared: PreparedUnlock, owner: AbortSignal) {
    owner.throwIfAborted()
    const current = matchingPreview(prepared, owner) ?? begin(owner)
    const { zenOnly, signal } = current
    try {
      if (!current.preview) current.wait?.abort()
      current.staged = undefined
      current.local = { root: prepared.root, cache: prepared.cache }
      current.live = source(prepared, signal, zenOnly)
      if (current.preview) {
        const promote = await current.preview.preparePromotion()
        signal.throwIfAborted()
        current.promote = promote
        return
      }
      const actions = controller(
        current.live,
        signal,
        update,
        zenOnly ? zenHistory : bookmarksHistory,
      )
      await actions.reload()
      signal.throwIfAborted()
    } catch (error) {
      signal.throwIfAborted()
      lock()
      if (error instanceof LibraryAccessError) throw error
      if (error instanceof BookmarkReadError) throw new LibraryAccessError(error.message)
      if (error instanceof SyncConflictError)
        throw new LibraryAccessError('Sync is updating your data. Try again when syncing finishes.')
      throw new LibraryAccessError(
        zenOnly
          ? 'Couldn’t load your synced Zen tabs. Check your connection and try again.'
          : 'Couldn’t read your bookmark data. Reload this page and try again. If this continues, contact your administrator.',
      )
    }
  }

  return { lock, dispose, preview, switchView, adopt, confirm, open, demo }
}
