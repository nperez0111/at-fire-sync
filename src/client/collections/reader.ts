import { createSyncStorage } from '../../../packages/client/index.ts'
import { parseInspectorJson } from '../../../packages/client/inspector-json.ts'
import type { LocalCrypto, StoredRecord } from '../../../packages/client/types.ts'
import { scopedOptions, type PreparedUnlock } from '../library-unlock.ts'
import { openCollectionKeys } from './access.ts'
import { safeCollectionError } from './errors.ts'
import { readBatch } from './scan.ts'

export const protectedMessage = 'Encryption key material is hidden.'
export type Row = { id: string; modified: number; value: unknown; error?: string }

export async function openCollectionSession(
  prepared: PreparedUnlock,
  collection: string,
  signal: AbortSignal,
  onUnauthorized?: (message: string) => void,
) {
  const { root } = prepared
  const storage = createSyncStorage(scopedOptions(prepared, { collection }, signal, onUnauthorized))
  async function reopen() {
    const snapshot = await storage.open(root.keyId, { signal })
    let keys: LocalCrypto | undefined
    if (!['meta', 'crypto', 'keyring', 'keys'].includes(collection)) {
      keys = (await openCollectionKeys(root, snapshot, signal)).keys
    }
    signal.throwIfAborted()

    async function read(row: StoredRecord): Promise<Row> {
      const { id, modified } = row
      // meta/global is plaintext. Never unwrap a key bundle into the viewer.
      if (!keys && collection !== 'meta')
        return { id, modified, value: null, error: protectedMessage }
      const value = keys
        ? await keys.decrypt(collection, row, parseInspectorJson)
        : parseInspectorJson(row.payload)
      // Password reveal belongs to the dedicated login browser.
      if (collection === 'passwords' && value && typeof value === 'object' && 'password' in value)
        return { id, modified, value: { ...value, password: '••••••••' } }
      return { id, modified, value }
    }
    async function page(cursor?: string): Promise<{ records: Row[]; next?: string }> {
      try {
        const { items, next } = await snapshot.page(collection, { cursor, limit: 25, signal })
        const records = await readBatch(items, signal, read, ({ id, modified }) => ({
          id,
          modified,
          value: null,
          error: 'Couldn’t read this record.',
        }))
        return { records, next }
      } catch (error) {
        throw safeCollectionError(error, signal, 'Couldn’t load this page. Refresh and try again.')
      }
    }
    return { snapshot, keys, page }
  }
  const session = await reopen().catch((error: unknown) => {
    throw safeCollectionError(
      error,
      signal,
      'Couldn’t open this collection. Check your account and recovery key.',
    )
  })
  return { session, reopen }
}

export async function openCollectionReader(
  prepared: PreparedUnlock,
  collection: string,
  signal: AbortSignal,
  onUnauthorized?: (message: string) => void,
) {
  const { session } = await openCollectionSession(prepared, collection, signal, onUnauthorized)
  return { page: session.page }
}
