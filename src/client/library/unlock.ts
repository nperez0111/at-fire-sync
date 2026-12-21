import { whileActive } from './wait.ts'
import { importRecoveryKey } from '../../../packages/client/index.ts'
import { LibraryAccessError, prepareUnlock, type PreparedUnlock } from '../library-unlock.ts'
import { supported } from '../passkey.js'
import { createLibraryCache, type LibraryCache } from '../library-cache.ts'
import { unlockKey, type Account } from '../verify.ts'
import {
  broadcast,
  trustStatus,
  changed,
  unavailable,
  Revoked,
  StaleSession,
  verify,
  verifyBrowserSession,
  verifySpace,
  type BrowserTrustState,
} from '../browser-access.ts'
import {
  inspectTrust,
  stopTrust,
  trust,
  TrustChanged,
  unseal,
  withoutLink,
  type LibraryAccount,
  type SpaceTrust,
} from '../library-trust.ts'

const locked = 'Locked. You’re still signed in.'
const storageError = 'Browser storage is unavailable.'

export type LibraryPreview = (
  input: { root: PreparedUnlock['root']; cache: Pick<LibraryCache, 'read'> },
  lifetime: AbortSignal,
  previewSignal: AbortSignal,
) => Promise<boolean>
type SavedKey = NonNullable<Awaited<ReturnType<typeof inspectTrust>>['saved']>

export type UnlockOptions = {
  account: LibraryAccount
  collection?: string
  preview?: LibraryPreview
  open: (prepared: PreparedUnlock, signal: AbortSignal) => Promise<void>
}

function openError(error: unknown) {
  return error instanceof LibraryAccessError ? error.message : 'Couldn’t open your data. Try again.'
}

// Enrollment loads data before their new trust revision exists.
// Retain only the latest ciphertext snapshot per collection until commit.
function stageCache(signal: AbortSignal) {
  type Write = Parameters<LibraryCache['write']>
  const pending = new Map<Write[0], Write[1]>()
  let live: LibraryCache | undefined
  signal.addEventListener(
    'abort',
    () => {
      pending.clear()
      live = undefined
    },
    { once: true },
  )
  const cache: LibraryCache = {
    async read(collection) {
      return live?.read(collection)
    },
    async write(collection, snapshot) {
      if (signal.aborted) return
      if (live) return live.write(collection, snapshot)
      pending.set(collection, snapshot)
    },
    async invalidate(collection) {
      pending.delete(collection)
      if (!signal.aborted) await live?.invalidate?.(collection)
    },
  }
  function activate(target: LibraryCache) {
    if (signal.aborted) return
    live = target
    for (const [collection, snapshot] of pending)
      void cache.write(collection, snapshot).catch(() => {})
    pending.clear()
  }
  return { cache, activate }
}

type BrowserAccess = {
  trust: BrowserTrustState | 'checking' | 'forgotten'
  saved: boolean
  pending?: 'lock' | 'forget'
  revocation?: unknown
  report(state: BrowserTrustState, revision?: string | null): void
  refresh(): Promise<void>
}

export function unlockState() {
  return {
    ready: false,
    previewing: false,
    busy: true,
    passkey: undefined as Account | undefined,
    status: '',
    entryRevision: 0,
    trustedRevision: undefined as string | undefined,
  }
}

export function createUnlock(
  props: UnlockOptions,
  browser: BrowserAccess,
  view: ReturnType<typeof unlockState>,
  cleanup: () => void,
) {
  const { report } = browser
  function canTrust() {
    const account = props.account
    return (
      browser.trust !== 'unavailable' &&
      !!account.binding &&
      (withoutLink(account) || !!(account.trustBinding && account.keyId))
    )
  }
  let active: AbortController | undefined
  let prepared: PreparedUnlock | undefined
  let page: AbortController | undefined
  let previewDeadline = 0
  let observedRevision: string | undefined
  let space: SpaceTrust | undefined
  let cleaning = false

  function release(message = '') {
    if (cleaning) return
    const previous = active
    active = undefined
    prepared = undefined
    view.entryRevision++
    view.ready = view.busy = view.previewing = false
    previewDeadline = 0
    view.status = message
    view.trustedRevision = undefined
    space = undefined
    if (previous) {
      cleaning = true
      try {
        previous.abort()
        cleanup()
      } finally {
        cleaning = false
      }
    }
  }

  function discardCredential() {
    const revision = view.trustedRevision
    const { did, binding, continuityBinding } = props.account
    if (revision) {
      // Only remove the rejected record. A different tab may already have
      // enrolled a replacement while the server was checking this one.
      const notice = { did, binding: continuityBinding ?? binding, revision, forget: false }
      broadcast({ ...notice, phase: 'revoke' })
      const refresh = () => broadcast(notice)
      void stopTrust(did, true, notice.binding, revision).then(refresh, refresh)
    }
  }

  function revoke(message: string) {
    discardCredential()
    release(message)
  }

  function recheck() {
    const signal = active?.signal
    if (previewDeadline && document.hidden) return release(unavailable)
    if (previewDeadline && Date.now() >= previewDeadline) view.previewing = false
    if (signal && view.previewing) void checkSession(signal)
    if (signal && !signal.aborted && view.ready && !document.hidden) void checkSession(signal)
  }

  async function checkSession(signal: AbortSignal) {
    try {
      await verify(props.account, signal, space)
      // Suspended documents may miss the lock notification.
      if (!signal.aborted && view.trustedRevision) {
        const state = await inspectTrust(props.account).catch(() => undefined)
        if (signal.aborted) return
        if (!state) {
          report('unavailable')
          return release()
        }
        if (state.revision !== view.trustedRevision || !state.saved || state.paused) {
          report(trustStatus(state), state.revision)
          release(state.saved ? '' : locked)
        }
      }
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof Revoked) revoke(error.message)
      else release(error instanceof StaleSession ? changed : unavailable)
    }
  }

  // Keep the original unlock and revision across library views.
  async function switchView(open: UnlockOptions['open']): Promise<boolean> {
    if (previewDeadline) {
      release()
      return false
    }
    if (!view.ready || !active || !prepared || browser.pending) return false
    const { signal } = active
    view.ready = false
    view.busy = true
    view.status = 'Opening…'
    try {
      if (signal.aborted) return false
      await checkSession(signal)
      if (signal.aborted) return false
      await open(prepared, signal)
      if (signal.aborted) return false
      await checkSession(signal)
      if (signal.aborted) return false
      opened()
      return true
    } catch (error) {
      if (!signal.aborted) release(openError(error))
      return false
    }
  }

  async function optionalPreview(
    preview: LibraryPreview,
    account: LibraryAccount,
    revision: string,
    savedKey: SavedKey,
    parent: AbortSignal,
  ) {
    // Keep the one-shot handoff even on timeout: the live read must consume
    // the cancelled decode rather than starting the same work a second time.
    const cache = createLibraryCache(account, revision, parent, savedKey.space)
    const reader = { read: cache.read }
    const child = new AbortController()
    const signal = AbortSignal.any([parent, child.signal])
    const budget = 2000
    const timer = setTimeout(() => child.abort(), budget)
    const until = Date.now() + budget

    // Only the read capability reaches the preview. Promote it after live verification.
    async function showPreview() {
      await verifyBrowserSession(account.binding, signal, account.trustBinding, true)
      signal.throwIfAborted()
      async function checkRevision() {
        const state = await inspectTrust(account)
        signal.throwIfAborted()
        if (!state.saved || state.paused || state.revision !== revision) throw new TrustChanged()
        if (document.hidden) throw Error(unavailable)
      }
      await checkRevision()
      signal.throwIfAborted()
      let value = await unseal(account, savedKey)
      signal.throwIfAborted()
      const root = await importRecoveryKey(value)
      value = ''
      signal.throwIfAborted()
      if (root.keyId !== (savedKey.space?.keyId ?? account.keyId)) throw new Revoked(changed)
      if (Date.now() >= until) return
      let displayed: boolean
      try {
        displayed = await preview({ root, cache: reader }, parent, signal)
      } catch {
        // An unreadable optional snapshot must not prevent a live open.
        return
      }
      signal.throwIfAborted()
      if (displayed) await checkRevision()
      signal.throwIfAborted()
      if (Date.now() >= until) return
      return displayed
    }

    try {
      const displayed = await whileActive(signal, showPreview)
      parent.throwIfAborted()
      if (displayed === undefined) child.abort()
      view.previewing = !!displayed && !signal.aborted
      return () => Object.assign(reader, cache)
    } finally {
      clearTimeout(timer)
    }
  }

  function opened() {
    view.busy = false
    view.status = ''
    view.ready = true
  }

  async function start(method: 'auto' | 'manual' | 'passkey', value = '') {
    if (!page || active || browser.pending) return
    active = new AbortController()
    const { signal } = active
    const account = { ...props.account }
    const cached = method === 'auto'
    const persist = canTrust()
    let previewTimer: ReturnType<typeof setTimeout> | undefined
    let promoteCache: (() => LibraryCache) | undefined
    view.busy = true
    view.status = 'Unlocking…'
    let failure = storageError
    try {
      const state = persist ? await inspectTrust(account) : undefined
      signal.throwIfAborted()
      const previousRevision = observedRevision
      if (state) observedRevision = state.revision
      // A concurrent lock or enrollment wins over an older form.
      if (!cached && state?.saved && !state.paused) {
        report('automatic', state.revision)
        return release('Sync data is available. Try again.')
      }
      if (
        !cached &&
        state &&
        state.revision !== previousRevision &&
        browser.trust !== 'forgotten' &&
        !(state.paused && browser.trust === 'paused')
      ) {
        report(trustStatus(state), state.revision)
        return release('Browser access changed. Try again.')
      }
      const writeTrust = persist && !cached
      const staged = writeTrust ? stageCache(signal) : undefined
      failure = 'Couldn’t verify this recovery key. Try again.'
      if (method === 'passkey' && view.passkey) {
        failure = 'Passkey unavailable or cancelled. Try again or use your recovery key.'
        value = await unlockKey(view.passkey, undefined, signal)
      }
      signal.throwIfAborted()
      if (cached) {
        report(trustStatus(state), state?.revision)
        if (!state?.saved || state.paused) {
          active = undefined
          view.busy = false
          view.status = ''
          return
        }
        failure = unavailable
        space = state.saved.space
        view.trustedRevision = state.revision
        if (props.preview && !props.collection && state.revision && !document.hidden) {
          // Withdraw stale UI even if live verification is slow. The live
          // request and any staged promotion still belong to the parent.
          const budget = 12_000
          previewDeadline = Date.now() + budget
          previewTimer = setTimeout(() => {
            if (!signal.aborted && previewDeadline) view.previewing = false
          }, budget)
          signal.addEventListener('abort', () => clearTimeout(previewTimer), { once: true })
          const [result] = await Promise.all([
            optionalPreview(props.preview, account, state.revision, state.saved, signal),
            verify(account, signal, space),
          ])
          signal.throwIfAborted()
          promoteCache = result
          if (!view.previewing) previewDeadline = 0
        } else await verify(account, signal, space)
        signal.throwIfAborted()
        failure = storageError
        const currentTrust = await inspectTrust(account)
        if (
          !currentTrust.saved ||
          currentTrust.revision !== state.revision ||
          currentTrust.paused
        ) {
          if (!signal.aborted) release('Browser access changed. Try unlocking again.')
          return
        }
        signal.throwIfAborted()
        failure =
          'Couldn’t unlock the saved key. Choose Lock Sync data in your account menu, then enter your key again.'
        value = await unseal(account, state.saved)
      }
      signal.throwIfAborted()
      try {
        const unlock = await prepareUnlock(account, value, signal, () => {
          if (!signal.aborted) discardCredential()
        })
        signal.throwIfAborted()
        if (space && unlock.root.keyId !== space.keyId) return revoke(changed)
        const cache =
          staged?.cache ??
          promoteCache?.() ??
          (cached && state?.revision
            ? createLibraryCache(account, state.revision, signal, space)
            : undefined)
        prepared = cache ? { ...unlock, cache } : unlock
        if (!writeTrust) value = ''
        if (previewDeadline && Date.now() >= previewDeadline) view.previewing = false
        await props.open(prepared, signal)
      } catch (error) {
        if (signal.aborted) return
        return release(openError(error))
      }
      signal.throwIfAborted()
      failure = unavailable
      if (persist && !cached && withoutLink(account)) {
        const verified = await verifySpace(account, signal, prepared.root.keyId)
        signal.throwIfAborted()
        space = verified
      } else await verify(account, signal, space)
      signal.throwIfAborted()
      if (persist) {
        failure = storageError
        const revision = writeTrust
          ? await trust(account, value, state?.revision, signal, space)
          : state?.revision
        value = ''
        signal.throwIfAborted()
        failure = storageError
        const committed = await inspectTrust(account)
        if (!revision || !committed.saved || committed.paused || committed.revision !== revision) {
          if (!signal.aborted) release('Browser access changed. Try unlocking again.')
          return
        }
        signal.throwIfAborted()
        view.trustedRevision = revision
        staged?.activate(createLibraryCache(account, revision, signal, space))
        report('automatic', revision)
      }
      previewDeadline = 0
      view.previewing = false
      opened()
      const check = setInterval(recheck, 60_000)
      signal.addEventListener('abort', () => clearInterval(check))
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof TrustChanged) {
        // The atomic write lost to an enrollment, pause or deletion. Never
        // carry the original consent into a retry against the new revision.
        release('Browser access changed. Try unlocking again.')
        void browser.refresh()
        return
      }
      if (failure === storageError) {
        report('unavailable')
        return release(
          cached ? '' : 'Couldn’t save your key. Continue again for access in this tab only.',
        )
      }
      if (error instanceof Revoked) return revoke(error.message)
      if (error instanceof StaleSession) return release(changed)
      release(failure)
    } finally {
      clearTimeout(previewTimer)
    }
  }

  async function loadPasskey(account: LibraryAccount, signal: AbortSignal) {
    if (!(await supported()) || signal.aborted) return
    const response = await fetch('/passkey/load', {
      signal,
      redirect: 'error',
      mode: 'same-origin',
      method: 'POST',
      headers: { 'x-account-binding': account.binding, 'content-type': 'application/json' },
      body: '{}',
    })
    if (!response.ok) return
    const result = await response.json()
    if (!signal.aborted && result.did === account.did && result.entries?.length)
      view.passkey = result
  }

  function hide() {
    page?.abort()
    page = undefined
    view.passkey = undefined
    release()
  }

  function initialize() {
    if (page) return
    page = new AbortController()
    const { signal } = page
    window.addEventListener('focus', recheck, { signal })
    document.addEventListener('visibilitychange', recheck, { signal })
    if (!withoutLink(props.account)) void loadPasskey({ ...props.account }, signal).catch(() => {})
    // A replacement panel can mount inside a still-live Shell while Forget
    // or sign-out is pending. No attempt owns the initial spinner in that case.
    // Stay on the entry form after settlement until an explicit retry.
    if (browser.pending || browser.revocation) view.busy = false
    else void start('auto')
  }

  function lock(forget: boolean) {
    release(forget ? locked : browser.saved ? '' : locked)
  }
  function reset() {
    if (!page) return
    hide()
    initialize()
  }
  return { initialize, hide, reset, lock, canTrust, start, switchView, invalidate: release }
}
