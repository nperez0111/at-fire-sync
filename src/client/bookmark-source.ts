import {
  createClient,
  createSyncStorage,
  SyncConflictError,
  type Bookmark,
  type Client,
  type ImportedRecoveryKey,
  type Row,
  type StoredRecord,
  type SyncStorageOptions,
} from '../../packages/client/index.ts'

// Only locally authored messages may reach the unlock screen.
export class BookmarkReadError extends Error {}
class TemporaryReadError extends BookmarkReadError {}

type Snapshot = {
  client: Pick<Client, 'bookmarks' | 'collections'>
  count?: number
  scanned?: (complete: boolean) => void
}

// Keep ciphertext local to this exact revision. Writes still authenticate and
// decode the original records (including unknown Firefox fields) and the server
// checks the session, generation and pinned revision on the conditional POST.
export async function openBookmarkSnapshot(
  options: SyncStorageOptions,
  recoveryKey: ImportedRecoveryKey,
  signal: AbortSignal,
) {
  let count: number | undefined
  const storage = createSyncStorage({
    ...options,
    async request(path, init) {
      if (init.method !== 'GET') return options.request(path, init)
      let response: Response
      try {
        response = await options.request(path, init)
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof TypeError)) throw error
        throw new TemporaryReadError('Couldn’t reach Sync. Check your connection and try again.')
      }
      const temporary = [408, 500, 502, 503, 504].includes(response.status)
      if (response.status === 429 || (temporary && response.headers.has('Retry-After')))
        throw new BookmarkReadError('Sync is busy. Wait a few minutes before trying again.')
      if (temporary)
        throw new TemporaryReadError('Sync is temporarily unavailable. Try again in a minute.')
      const total = response.headers.get('X-Bookmark-Count')
      if (path === '/info/collections' && total !== null) count = Number(total)
      return response
    },
  })
  const records = new Map<string, StoredRecord>()
  let budget = 8 * 1024 * 1024
  let complete = false
  const client = await createClient({
    recoveryKey,
    signal,
    storage: {
      async open(keyId, options) {
        const snapshot = await storage.open(keyId, options)
        return {
          ...snapshot,
          async page(name, query) {
            const page = await snapshot.page(name, query)
            if (name === 'bookmarks') {
              for (const row of page.items) {
                if (row.payload.length > budget) continue
                budget -= row.payload.length
                records.set(row.id, row)
              }
            }
            return page
          },
          async getMany(name, ids, query) {
            signal.throwIfAborted()
            query?.signal?.throwIfAborted()
            if (name !== 'bookmarks' || (!complete && ids.some((id) => !records.has(id)))) {
              const rows = await snapshot.getMany(name, ids, query)
              if (name === 'crypto' && ids.includes('keys') && !rows.has('keys'))
                throw new BookmarkReadError(
                  'No Sync encryption keys found. Choose Sync Now in Firefox, then try again.',
                )
              return rows
            }
            const result = new Map<string, StoredRecord>()
            for (const id of ids) {
              const row = records.get(id)
              if (row) result.set(id, row)
            }
            return result
          },
        }
      },
    },
  })
  return {
    client,
    count,
    scanned(full: boolean) {
      // Only a complete scan proves absence for the generated ID collision check.
      complete = full && records.size === count
    },
  }
}

// Keep a single tab-local snapshot, including tombstones. Only install it after
// the last page succeeds. A physical removal or TTL expiry won't produce a
// tombstone, so check the live record count before trusting a delta.
export function bookmarkSource(
  open: () => Promise<Snapshot>,
  signal: AbortSignal,
  progress: (loaded: number, total?: number) => void,
) {
  let cache: { rows: Map<string, Row<Bookmark>>; times: Client['collections'] } | undefined
  signal.addEventListener(
    'abort',
    () => {
      cache = undefined
    },
    { once: true },
  )

  async function read({ client, count, scanned }: Snapshot) {
    signal.throwIfAborted()
    const times = client.collections
    const last = cache?.times.get('bookmarks')
    const incremental =
      cache &&
      count !== undefined &&
      last !== undefined &&
      (times.get('bookmarks') ?? 0) >= last &&
      times.get('crypto') === cache.times.get('crypto') &&
      times.get('meta') === cache.times.get('meta')

    if (incremental && cache && times.get('bookmarks') === last && count === cache.rows.size)
      return {
        api: client.bookmarks,
        rows: cache.rows.values(),
        unreadable: 0,
        hasZen: times.has('spaces'),
      }

    async function scan(after?: number) {
      const rows = new Map<string, Row<Bookmark>>()
      let unreadable = 0
      const onUnreadable = () => {
        unreadable++
      }
      for await (const row of client.bookmarks.scan({
        signal,
        after,
        onUnreadable,
        concurrency: 8,
      })) {
        rows.set(row.id, row)
        if (after === undefined && rows.size % 100 === 0) progress(rows.size, count)
      }
      signal.throwIfAborted()
      // Scans are newest first; unchanged records follow the entire delta.
      if (after !== undefined && cache)
        for (const [id, row] of cache.rows) if (!rows.has(id)) rows.set(id, row)
      return { rows, unreadable, full: after === undefined }
    }

    let data = await scan(incremental ? last : undefined)
    if (incremental && (data.unreadable || data.rows.size !== count)) data = await scan()
    const { rows, unreadable } = data
    if (count !== undefined && rows.size + unreadable !== count)
      throw new TemporaryReadError(
        'Only part of your bookmark library arrived. Try again when Firefox finishes syncing.',
      )
    scanned?.(data.full && !unreadable)
    cache = unreadable ? undefined : { rows, times }
    return { api: client.bookmarks, rows: rows.values(), unreadable, hasZen: times.has('spaces') }
  }

  return async () => {
    signal.throwIfAborted()
    try {
      return await read(await open())
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof SyncConflictError || error instanceof TemporaryReadError)) throw error
      // Reopen once so partial pages never cross revisions. Never replay a write.
      return read(await open())
    }
  }
}
