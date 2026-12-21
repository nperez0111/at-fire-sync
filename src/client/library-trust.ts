import { text } from './keys.js'

export type LibraryAccount = {
  did: string
  binding: string
  continuityBinding?: string
  keyId?: string
  trustBinding?: string
}
export type SpaceTrust = { keyId: string; trustBinding: string }
type Envelope = {
  key: CryptoKey
  iv: Uint8Array<ArrayBuffer>
  ciphertext: ArrayBuffer
  scope: string
  binding: string
  space?: SpaceTrust
}
type RecordState = { revision: string; saved?: Envelope; paused?: boolean }

const name = 'at-fire-sync:library'
const store = 'accounts'
export function withoutLink(account: LibraryAccount) {
  return account.keyId === undefined && account.trustBinding === undefined
}

function scope(account: LibraryAccount, space?: SpaceTrust) {
  const { did, keyId, trustBinding } = account
  const binding = account.continuityBinding ?? account.binding
  if (space) {
    if (!withoutLink(account) || !did || !binding || !space.keyId || !space.trustBinding)
      throw Error('Invalid Space binding')
    return JSON.stringify([
      name,
      location.origin,
      did,
      binding,
      'space',
      space.keyId,
      space.trustBinding,
    ])
  }
  // Keep the original associated data for linked accounts.
  if (!did || !binding || !keyId || !trustBinding) throw Error('Missing link')
  return JSON.stringify([name, location.origin, did, binding, keyId, trustBinding])
}
export { scope as trustScope }

// Binary keys are trust records. Array keys belong to that account's cache,
// so existing v1 databases need no migration or exclusive upgrade lock.
type CacheAccess = {
  mode: 'readonly' | 'readwrite'
  run(rows: IDBObjectStore, id: ArrayBuffer, row?: RecordState): void
}

// Keep the comparison and write in one transaction. A lock or forget in
// another tab must win over a slow unlock, even before its message arrives.
async function access(
  did: string,
  change?: (row?: RecordState) => RecordState,
  signal?: AbortSignal,
  cache?: CacheAccess,
) {
  const id = await crypto.subtle.digest('SHA-256', text.encode(did))
  signal?.throwIfAborted()
  return new Promise<RecordState | undefined>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store)
    request.onerror = () => reject(request.error)
    let blocked = false
    request.onblocked = () => {
      blocked = true
      reject(Error('Storage blocked'))
    }
    request.onsuccess = () => {
      const db = request.result
      try {
        if (blocked) return
        signal?.throwIfAborted()
        const tx = db.transaction(store, cache?.mode ?? (change ? 'readwrite' : 'readonly'))
        const rows = tx.objectStore(store)
        const read = rows.get(id)
        let row: RecordState | undefined
        read.onsuccess = () => {
          try {
            row = read.result
            cache?.run(rows, id, row)
            if (change) {
              const revision = row?.revision
              const next = change(row)
              if (next === row) return
              row = next
              if (row.revision !== revision)
                rows.delete(IDBKeyRange.bound([id], [id, []], false, true))
              rows.put(row, id)
            }
          } catch (error) {
            tx.abort()
            reject(error)
          }
        }
        const cancel = () => {
          try {
            tx.abort()
          } catch {
            /* Already committed. */
          }
        }
        signal?.addEventListener('abort', cancel)
        tx.oncomplete = () => {
          signal?.removeEventListener('abort', cancel)
          resolve(row)
        }
        tx.onabort = () => {
          signal?.removeEventListener('abort', cancel)
          reject(tx.error)
        }
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export async function accessTrustedCache(
  account: LibraryAccount,
  revision: string,
  space: SpaceTrust | undefined,
  signal: AbortSignal,
  mode: CacheAccess['mode'],
  run: (rows: IDBObjectStore, id: ArrayBuffer) => void,
) {
  const expected = scope(account, space)
  await access(account.did, undefined, signal, {
    mode,
    run(rows, id, row) {
      if (
        !revision ||
        row?.revision !== revision ||
        row.paused ||
        !row.saved ||
        row.saved.binding !== (account.continuityBinding ?? account.binding) ||
        row.saved.scope !== expected ||
        scope(account, row.saved.space) !== expected
      )
        throw Error('Trust changed')
      run(rows, id)
    },
  })
}

export async function savedRevision(did: string) {
  return (await access(did))?.revision
}

export async function inspectTrust(account: LibraryAccount) {
  const row = await access(account.did)
  const candidate = row?.saved
  const saved =
    candidate &&
    candidate.binding === (account.continuityBinding ?? account.binding) &&
    (candidate.space ? withoutLink(account) : account.keyId && account.trustBinding) &&
    candidate.scope === scope(account, candidate.space)
      ? candidate
      : undefined
  return { saved, paused: row?.paused, revision: row?.revision }
}

export async function unseal(account: LibraryAccount, saved: Envelope) {
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: saved.iv, additionalData: text.encode(scope(account, saved.space)) },
    saved.key,
    saved.ciphertext,
  )
  try {
    return new TextDecoder().decode(bytes)
  } finally {
    new Uint8Array(bytes).fill(0)
  }
}

export class TrustChanged extends Error {}

export async function trust(
  account: LibraryAccount,
  value: string,
  revision: string | undefined,
  signal: AbortSignal,
  space?: SpaceTrust,
) {
  const associated = scope(account, space)
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: text.encode(associated) },
    key,
    text.encode(value),
  )
  const updated = await access(
    account.did,
    (row) => {
      signal.throwIfAborted()
      if (row?.revision !== revision) throw new TrustChanged('Trust changed')
      return {
        revision: crypto.randomUUID(),
        saved: {
          key,
          iv,
          ciphertext,
          scope: associated,
          binding: account.continuityBinding ?? account.binding,
          ...(space && { space }),
        },
      }
    },
    signal,
  )
  return updated?.revision
}

export async function stopTrust(
  did: string,
  forget: true,
  binding?: string,
  revision?: string | null,
  signal?: AbortSignal,
) {
  // Keep only a revision under a hashed identifier after forgetting.
  const updated = await access(
    did,
    (row) => {
      // null pins an observed empty slot; undefined is reserved for callers
      // explicitly removing the whole binding. Check within the write lock.
      if (revision !== undefined && (row?.revision ?? null) !== revision) {
        if (!row) throw new TrustChanged()
        return row
      }
      if (binding !== undefined && row?.saved && row.saved.binding !== binding) return row
      if (!forget) throw Error('Expected explicit removal')
      return { revision: crypto.randomUUID() }
    },
    signal,
  )
  return !updated?.saved
}

// Only an unqualified notice confirms persistence. Revocation must reach
// open views before the transaction, even if the write later fails.
export type LockNotice = {
  did: string
  binding?: string
  revision?: string
  removal?: boolean
  forget: boolean
  phase?: 'revoke' | 'pause-failed' | 'forget-failed'
}
// BroadcastChannel also delivers to other channel instances in this window.
// Ignore that echo: a synchronous event already cleared this document.
let sender: string | undefined

export function notifyLock(notice: LockNotice) {
  window.dispatchEvent(new CustomEvent(name, { detail: notice }))
}

export function listenForLock(receive: (notice: LockNotice) => void) {
  function local(event: Event) {
    receive((event as CustomEvent<LockNotice>).detail)
  }
  window.addEventListener(name, local)
  let channel: BroadcastChannel | undefined
  try {
    channel = new BroadcastChannel(name)
    channel.onmessage = ({ data }) => {
      if (!sender || data.sender !== sender) receive(data)
    }
  } catch {
    /* Storage events work without BroadcastChannel. */
  }
  function listener(event: StorageEvent) {
    if (event.key === name && event.newValue) {
      try {
        receive(JSON.parse(event.newValue))
      } catch {
        /* Invalid notice. */
      }
    }
  }
  window.addEventListener('storage', listener)
  return () => {
    channel?.close()
    window.removeEventListener(name, local)
    window.removeEventListener('storage', listener)
  }
}

export function announceLock(notice: LockNotice) {
  try {
    sender ??= crypto.randomUUID()
    const channel = new BroadcastChannel(name)
    channel.postMessage({ ...notice, sender })
    channel.close()
  } catch {
    try {
      localStorage.setItem(name, JSON.stringify(notice))
      localStorage.removeItem(name)
    } catch {
      // Notification failure must never block deletion. Tabs also check on focus.
    }
  }
}
