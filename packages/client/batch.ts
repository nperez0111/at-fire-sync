import { sealed, type LocalCrypto, type Snapshot } from './types.js'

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
