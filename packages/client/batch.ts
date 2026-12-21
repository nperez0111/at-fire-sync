import { SyncConflictError } from './storage.js'
import { sealed, type LocalCrypto, type Snapshot, type WriteResult } from './types.js'

// The head can change while reading the affected records, before commit.
export function conditional<T extends unknown[]>(write: (...args: T) => Promise<WriteResult>) {
  return async (...args: T): Promise<WriteResult> => {
    try {
      return await write(...args)
    } catch (error) {
      if (error instanceof SyncConflictError) return { status: 'conflict' }
      throw error
    }
  }
}

// The first replacement is the operation's target; related records follow in wire order.
export async function commitEncrypted(
  snapshot: Snapshot,
  crypto: LocalCrypto,
  collection: string,
  values: readonly { readonly id: string; readonly [field: string]: unknown }[],
  { ttl, signal }: { ttl?: number; signal?: AbortSignal } = {},
) {
  if (!values.length) throw new Error('Empty Sync batch')
  const targetId = values[0].id
  const records = await Promise.all(
    values.map(async (value) => {
      const encrypted = await crypto.encrypt(collection, value)
      return ttl ? { ...encrypted, ttl } : encrypted
    }),
  )
  signal?.throwIfAborted()
  return snapshot.commit({
    [sealed]: true,
    did: snapshot.did,
    keyId: snapshot.keyId,
    ifRevision: snapshot.revision,
    collection,
    targetId,
    records,
  })
}
