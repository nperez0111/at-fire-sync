import {
  announceLock,
  inspectTrust,
  notifyLock,
  stopTrust,
  TrustChanged,
  type LibraryAccount,
  type LockNotice,
  type SpaceTrust,
} from './library-trust.ts'

export const changed = 'Your sign-in or Sync account changed. Reload this page to continue.'
export const unavailable = 'Couldn’t verify this session. Check your connection and try again.'
export function broadcast(notice: LockNotice) {
  notifyLock(notice)
  announceLock(notice)
}

export async function forgetBrowser(
  did: string,
  binding?: string,
  signal?: AbortSignal,
  revision?: string | null,
) {
  signal?.throwIfAborted()
  const notice = { did, forget: false, binding, ...(revision && { revision, removal: true }) }
  if (revision !== null) broadcast({ ...notice, phase: 'revoke' })
  try {
    const cleared = await stopTrust(did, true, binding, revision, signal)
    signal?.throwIfAborted()
    if (!cleared && revision !== undefined) throw new TrustChanged()
    if (cleared && revision !== null) broadcast({ ...notice, forget: true })
  } catch (error) {
    if (!signal?.aborted && revision !== null) broadcast({ ...notice, phase: 'forget-failed' })
    throw error
  }
}

export type BrowserTrustState = 'none' | 'automatic' | 'paused' | 'unavailable'

export function trustStatus(state?: Awaited<ReturnType<typeof inspectTrust>>): BrowserTrustState {
  return !state?.saved ? 'none' : state.paused ? 'paused' : 'automatic'
}

export async function browserTrustState(
  did: string,
  binding: string,
  keyId?: string,
  trustBinding?: string,
  observed?: (revision: string | null) => void,
): Promise<BrowserTrustState> {
  if (!binding) return 'none'
  try {
    const state = await inspectTrust({ did, binding, keyId, trustBinding })
    observed?.(state.saved ? (state.revision ?? null) : null)
    return trustStatus(state)
  } catch {
    return 'unavailable'
  }
}

export class Revoked extends Error {}
export class StaleSession extends Error {}

function checkAuthorization(response: Response) {
  if (response.status === 403 && response.headers.get('X-AT-Sync-Error') === 'stale_session')
    throw new StaleSession(changed)
  if (response.status === 401 || response.status === 403) throw new Revoked(changed)
}

export async function verifySpace(
  account: LibraryAccount,
  signal: AbortSignal,
  keyId: string,
  original?: string,
): Promise<SpaceTrust> {
  const response = await fetch('/api/bookmarks/space-trust', {
    method: 'POST',
    signal,
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
    headers: { 'x-account-binding': account.binding, 'content-type': 'application/json' },
    body: JSON.stringify({ keyId, trustBinding: original }),
  })
  // This endpoint reserves 409 for reset or generation mismatch.
  checkAuthorization(response)
  if (response.status === 409) throw new Revoked(changed)
  if (response.status !== 200) throw Error(unavailable)
  const { trustBinding } = await response.json()
  if (typeof trustBinding !== 'string' || !/^[\w-]{43}$/.test(trustBinding))
    throw Error(unavailable)
  if (original !== undefined && trustBinding !== original) throw new Revoked(changed)
  return { keyId, trustBinding }
}

export async function verify(account: LibraryAccount, signal: AbortSignal, space?: SpaceTrust) {
  if (space) return verifySpace(account, signal, space.keyId, space.trustBinding)
  await verifyBrowserSession(account.binding, signal, account.trustBinding)
}

export async function verifyBrowserSession(
  binding: string,
  signal: AbortSignal,
  trustBinding?: string,
  preview = false,
) {
  const response = await fetch('/api/bookmarks/session', {
    signal,
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
    headers: {
      'x-account-binding': binding,
      ...(preview && { 'x-library-preview': '1' }),
      ...(trustBinding && { 'x-trust-binding': trustBinding }),
    },
  })
  checkAuthorization(response)
  if (response.status !== 204) throw Error(unavailable)
}
