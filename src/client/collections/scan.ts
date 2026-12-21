import type { Snapshot, StoredRecord } from '../../../packages/client/types.ts'

// Keep page failures outside the per-record recovery path. Only the server's
// cursor signals continuation, even on a short or empty page.
export async function* scanPages(
  snapshot: Pick<Snapshot, 'page'>,
  collection: string,
  signal: AbortSignal,
  limit = 25,
  after?: number,
) {
  let cursor: string | undefined
  do {
    signal.throwIfAborted()
    const page = await snapshot.page(collection, { cursor, limit, signal, after })
    signal.throwIfAborted()
    yield page.items
    signal.throwIfAborted()
    cursor = page.next
  } while (cursor)
}

// Preserve wire order and never expose a decryption/parser error to the UI.
export async function readBatch<T, F>(
  items: readonly StoredRecord[],
  signal: AbortSignal,
  read: (row: StoredRecord) => Promise<T>,
  unreadable: (row: StoredRecord) => F,
  concurrency = items.length || 1,
) {
  signal.throwIfAborted()
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError()
  const rows: (T | F)[] = []
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency)
    const results = await Promise.allSettled(batch.map(async (row) => read(row)))
    signal.throwIfAborted()
    results.forEach((result, index) => {
      rows.push(result.status === 'fulfilled' ? result.value : unreadable(batch[index]))
    })
  }
  return rows
}
