import { importRecoveryKey, type SyncStorageOptions } from '../../packages/client/index.ts'
import { inspectorCollection } from '../../shared/collections.ts'
import { bindingProof } from './keys.js'
import type { LibraryAccount } from './library-trust.ts'
import type { LibraryCache } from './library-cache.ts'
import { spaceError, spaceReason } from './space-error.ts'

export class LibraryAccessError extends Error {}

// Capture the account for this attempt before awaiting browser crypto.
export async function prepareUnlock(
  { did, binding, keyId }: LibraryAccount,
  value: string,
  signal: AbortSignal,
  onRevoked?: () => void,
) {
  signal.throwIfAborted()
  const root = await importRecoveryKey(value).catch(() => {
    signal.throwIfAborted()
    throw new LibraryAccessError('Enter the complete recovery key.')
  })
  signal.throwIfAborted()
  if (keyId && root.keyId !== keyId)
    throw new LibraryAccessError('This key doesn’t match the connected account.')
  const proof = await bindingProof(value.slice(14))
  signal.throwIfAborted()
  return { did, binding, root, proof, ...(onRevoked && { onRevoked }) } as const
}

export type PreparedUnlock = Awaited<ReturnType<typeof prepareUnlock>> & {
  readonly cache?: LibraryCache
}

export function scopedOptions(
  { did, binding, root: { keyId }, proof, onRevoked }: PreparedUnlock,
  scope: 'bookmarks' | 'zen' | 'passwords' | 'clients' | { collection: string },
  signal: AbortSignal,
  onUnauthorized?: (message: string) => void,
): SyncStorageOptions {
  signal.throwIfAborted()
  const writer =
    scope === 'clients' ? '/api/devices' : scope === 'passwords' ? '/api/passwords' : undefined
  const inspector = !!writer || typeof scope === 'object'
  const collection = typeof scope === 'object' ? scope.collection : scope
  if (inspector && !inspectorCollection(collection))
    throw new LibraryAccessError('Invalid collection.')
  const base = inspector ? '/api/inspector' : '/api/bookmarks'
  const header = inspector ? 'x-inspector-collection' : 'x-bookmark-library'
  const target = inspector ? collection : scope === 'zen' ? 'zen' : '1'
  return {
    did,
    keyId,
    async request(path, init) {
      signal.throwIfAborted()
      const headers = new Headers(init.headers)
      headers.delete('x-inspector-collection')
      headers.delete('x-bookmark-library')
      headers.set(header, target)
      headers.set('x-account-binding', binding)
      headers.set('x-sync-key-id', keyId)
      headers.set('x-sync-proof', proof)
      const endpoint = writer && init.method === 'POST' ? writer : base
      const response = await fetch(endpoint + path, {
        ...init,
        signal,
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        headers: Object.fromEntries(headers),
      })
      signal.throwIfAborted()
      const { status } = response
      if (response.ok || status === 412) return response
      const denied = status === 401 || status === 403
      if (inspector && !denied && status !== 409) return response
      // Older servers only include the reason in JSON. Never read a denial
      // body or let a delayed reply invalidate a replacement session.
      const reason = spaceReason(response.headers.get('X-AT-Sync-Error'))
      const failure = reason ?? (denied ? undefined : await spaceError(response))
      signal.throwIfAborted()
      if (denied || (status === 409 && failure?.generationChanged)) {
        const message = failure?.message ?? 'Your sign-in changed. Reload this page to continue.'
        // A data request can also be denied because another tab rotated
        // the session. Only a confirmed mismatch should erase local trust.
        if (failure?.generationChanged) onRevoked?.()
        onUnauthorized?.(message)
        throw new LibraryAccessError(message)
      }
      if (!inspector && init.method === 'GET') {
        if (failure) throw new LibraryAccessError(failure.message)
        if (status === 409)
          throw new LibraryAccessError(
            'Couldn’t verify your Firefox Space (409). Check that you’re using the same account and server as Firefox. If this continues, contact your administrator.',
          )
      }
      return response
    },
  }
}
