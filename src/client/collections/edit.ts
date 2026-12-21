import { commitEncrypted } from '../../../packages/client/batch.ts'
import { SyncConflictError } from '../../../packages/client/index.ts'
import { parseInspectorJson } from '../../../packages/client/inspector-json.ts'
import type { LocalCrypto, Snapshot, StoredRecord } from '../../../packages/client/types.ts'
import { readBatch, scanPages } from './scan.ts'

export async function commitRecord(
  snapshot: Snapshot,
  keys: LocalCrypto,
  collection: string,
  draft: { id: string; [field: string]: unknown },
  signal: AbortSignal,
  unconfirmed: () => Error = () => new Error('Save unconfirmed'),
) {
  signal.throwIfAborted()
  const result = await commitEncrypted(snapshot, keys, collection, [draft], { signal })
  signal.throwIfAborted()
  if (result.status === 'conflict') throw new SyncConflictError()
  if (result.status !== 'committed') throw unconfirmed()
}

// Only retain originals for live rows accepted by the domain reader. A
// confirmed write consumes the revision for every row in the editor.
export async function scanEditable<T>(
  snapshot: Snapshot,
  keys: LocalCrypto,
  collection: 'clients' | 'passwords',
  signal: AbortSignal,
  decode: (row: StoredRecord, raw: Record<string, unknown>) => T | undefined,
) {
  const originals = new Map<string, Record<string, unknown>>()
  const records: T[] = []
  let skipped = 0
  async function read(row: StoredRecord) {
    const value = await keys.decrypt(collection, row, parseInspectorJson)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    const raw = value as Record<string, unknown>
    const record = decode(row, raw)
    if (record !== undefined) return { id: row.id, raw, record }
  }
  for await (const items of scanPages(snapshot, collection, signal)) {
    const batch = await readBatch(
      items,
      signal,
      read,
      () => {
        skipped++
        return undefined
      },
      collection === 'clients' ? 1 : 25,
    )
    for (const entry of batch) {
      if (!entry) continue
      originals.set(entry.id, entry.raw)
      records.push(entry.record)
    }
  }
  async function commit(draft: { id: string; [field: string]: unknown }) {
    await commitRecord(snapshot, keys, collection, draft, signal)
    originals.clear()
  }
  return { originals, records, skipped, commit }
}
