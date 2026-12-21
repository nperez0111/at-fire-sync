import { createSyncStorage, SyncConflictError } from '../../packages/client/index.ts'
import { parseInspectorJson } from '../../packages/client/inspector-json.ts'
import { historyPageSize } from '../../shared/collections.ts'
import { openCollectionKeys } from './collections/access.ts'
import { CollectionConflictError } from './collections/errors.ts'
import { scopedOptions, type PreparedUnlock } from './library-unlock.ts'
import { LibraryPages, mountedReader } from './library/baseline.ts'

type Page = { records: { id: string; value: unknown }[]; next?: string }

export async function openHistory(
  prepared: PreparedUnlock,
  signal: AbortSignal,
  onUnauthorized?: () => void,
) {
  const reader = mountedReader('history', signal, prepared.cache)
  await reader.beforeOpen()
  const options = scopedOptions(prepared, { collection: 'history' }, signal, onUnauthorized)
  let count: number | undefined
  const storage = createSyncStorage({
    ...options,
    async request(path, init) {
      const response = await options.request(path, init)
      const total = response.headers.get('X-History-Count')
      if (path === '/info/collections' && total !== null && /^\d+$/.test(total))
        count = Number(total)
      return response
    },
  })
  const snapshot = await storage.open(prepared.root.keyId, { signal })
  const pages = new LibraryPages(options.request, prepared.root)
  const { keys, bundle } = await openCollectionKeys(prepared, snapshot, signal)
  pages.keys = bundle

  // Hold back deltas until verified. On a full scan the timeline can display
  // each live page and retry a failed cursor before committing the snapshot.
  const first = Promise.withResolvers<Page>()
  const finished = Promise.withResolvers<void>()
  const abort = () => finished.resolve()
  let full: Page | undefined
  let nextPage: (cursor?: string) => Promise<Page>
  async function scan(after?: number) {
    const records = new Map<string, unknown>()
    let unreadable = 0
    async function fetchPage(cursor?: string) {
      const { items, next } = await pages.page(snapshot, 'history', {
        cursor,
        after,
        limit: historyPageSize,
        signal,
      })
      const batch = await Promise.all(
        items.map(async (row) => {
          try {
            const value = await keys.decrypt('history', row, parseInspectorJson)
            if (value === null) throw new Error()
            return { id: row.id, value }
          } catch {
            unreadable++
            return { id: row.id, value: null }
          }
        }),
      )
      signal.throwIfAborted()
      for (const { id, value } of batch) if (value !== null) records.set(id, value)
      return { records: batch, next }
    }
    let batch = await fetchPage()
    if (after !== undefined) {
      while (batch.next) batch = await fetchPage(batch.next)
    } else {
      full = batch
      if (batch.next) {
        nextPage = fetchPage
        signal.addEventListener('abort', abort, { once: true })
        first.resolve(batch)
        await finished.promise
        signal.removeEventListener('abort', abort)
        signal.throwIfAborted()
      }
    }
    return { records, unreadable }
  }
  const verified = reader.read(
    snapshot.collections,
    count,
    pages,
    scan,
    () => new CollectionConflictError(),
  )
  const initial = await Promise.race([
    first.promise,
    verified.then(
      ({ records }) => full ?? { records: Array.from(records, ([id, value]) => ({ id, value })) },
    ),
  ])
  async function page(cursor: string) {
    try {
      const batch = await nextPage(cursor)
      if (!batch.next) {
        finished.resolve()
        await verified
      }
      return batch
    } catch (error) {
      if (error instanceof SyncConflictError) throw new CollectionConflictError()
      throw error
    }
  }
  return { first: initial, page, signal }
}
