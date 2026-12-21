import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
} from 'vue'
import { listenForLock, type LibraryAccount } from '../../src/client/library-trust'
import { bounded } from '../../src/client/bounded'
import { clearRecoverySession } from '../../src/client/session.js'
import {
  browserTrustState,
  forgetBrowser,
  verifyBrowserSession,
  type BrowserTrustState,
} from '../../src/client/browser-access'

type Identity = () => Pick<LibraryAccount, 'did'> & Partial<LibraryAccount>
export function accountSources(account: Identity) {
  return [
    () => account().did,
    () => account().binding,
    () => account().continuityBinding,
    () => account().keyId,
    () => account().trustBinding,
  ] as const
}
type Action = 'lock' | 'forget'
const key: InjectionKey<ReturnType<typeof observe>> = Symbol('browser trust')

// A workspace route change can destroy both the initiating Shell and its
// observer. Keep only the action and its outcome across that gap. Never use
// the continuity binding to block a successor's independent page session.
type Revocation = {
  did: string
  binding: string
  action: 'forget' | 'sign-out'
  owner?: AbortController
  link?: string
  target?: string | null | Promise<string | null>
  failure?: 'verification' | 'storage' | 'logout'
}
function linkOf({ continuityBinding, binding, keyId, trustBinding }: ReturnType<Identity>) {
  return JSON.stringify([continuityBinding ?? binding, keyId, trustBinding])
}
const actions = new WeakMap<Document, ReturnType<typeof documentActions>>()
function documentActions() {
  return shallowRef<Revocation[]>([])
}

function revocations() {
  if (typeof document === 'undefined') return documentActions()
  let state = actions.get(document)
  if (!state) actions.set(document, (state = documentActions()))
  return state
}

// Presentation state only. The unlock controller must independently check
// authority and the saved record's revision before using any key.
function observe(account: Identity) {
  const trust = ref<BrowserTrustState | 'checking' | 'forgotten'>(
    account().binding ? 'checking' : 'none',
  )
  const saved = computed(() => trust.value === 'automatic' || trust.value === 'paused')
  const operations = revocations()
  const revocation = computed(() => {
    const { did, binding } = account()
    return operations.value.find((item) => item.did === did && item.binding === binding)
  })
  const locking = ref(false)
  const pending = computed<Action | undefined>(() =>
    revocation.value && !revocation.value.failure ? 'forget' : locking.value ? 'lock' : undefined,
  )
  const error = ref<'forget'>()
  const verificationFailed = ref(false)
  const warning = computed(() =>
    error.value && verificationFailed.value
      ? 'Couldn’t verify this page. Saved access hasn’t changed. Check your connection or reload and try again.'
      : undefined,
  )
  const listeners = new Map<(forget: boolean) => void, (() => string | undefined) | undefined>()
  let revision = 0
  let credential: string | null | undefined
  let reading: Promise<string | null> | undefined
  let unsubscribe: (() => void) | undefined

  function report(state: BrowserTrustState, observed?: string | null) {
    if (pending.value === 'forget') return
    revision++
    if (state !== 'unavailable') credential = state === 'none' ? null : (observed ?? null)
    trust.value = state
    if (state === 'none') error.value = undefined
  }

  async function refresh() {
    if (!unsubscribe || pending.value === 'forget') return
    const current = ++revision
    const { did, binding, continuityBinding, keyId, trustBinding } = account()
    if (!binding) return report('none')
    let observed: string | null = null
    const result = bounded(AbortSignal.timeout(2000), () =>
      browserTrustState(did, continuityBinding ?? binding, keyId, trustBinding, (value) => {
        observed = value
      }),
    ).catch(() => 'unavailable' as const)
    reading = result.then(() => observed)
    const state = await result
    if (current === revision) report(state, observed)
  }

  function stopped(forget: boolean) {
    error.value = undefined
    if (forget) {
      credential = null
      trust.value = 'forgotten'
    } else if (saved.value) trust.value = 'paused'
    else if (trust.value === 'checking') trust.value = 'unavailable'
  }

  // Cancel and temporary Lock only own this document. Keep pending through
  // the render so the panel can restore focus after the private view clears.
  async function lock() {
    if (!unsubscribe || pending.value) return false
    locking.value = true
    try {
      for (const invalidate of listeners.keys()) invalidate(false)
      await nextTick()
      return true
    } finally {
      locking.value = false
    }
  }

  function begin(
    action: Revocation['action'],
    did: string,
    binding: string,
    owner?: AbortController,
  ) {
    const previous = revocation.value
    const entry = { did, binding, action, owner, link: linkOf(account()) }
    // Retry must not retarget a replacement found by a focus/status refresh.
    const target =
      previous?.action === action && previous.link === entry.link && previous.target !== undefined
        ? previous.target
        : credential === undefined
          ? (reading ?? null)
          : credential
    operations.value = [...operations.value.filter((item) => item !== previous), entry]
    function finish(failure?: Revocation['failure']) {
      if (!operations.value.includes(entry)) return
      const others = operations.value.filter((item) => item !== entry)
      operations.value = failure
        ? [...others, { did, binding, action, failure, link: entry.link, target }]
        : others
    }
    return { target, finish }
  }

  function dismissFailure() {
    const entry = revocation.value
    if (entry?.failure) operations.value = operations.value.filter((item) => item !== entry)
  }

  watch(
    revocation,
    (entry, prior) => {
      if (!unsubscribe) return
      if (entry && !entry.failure) {
        revision++
        error.value = undefined
        verificationFailed.value = false
        for (const invalidate of listeners.keys()) invalidate(false)
      } else if (entry?.failure) {
        if (entry.failure !== 'logout') {
          verificationFailed.value = entry.failure === 'verification'
          error.value = 'forget'
        }
        if (entry.failure === 'storage' || trust.value === 'checking') void refresh()
      } else if (
        prior &&
        !prior.failure &&
        prior.did === account().did &&
        prior.binding === account().binding
      ) {
        // A replaced link can keep the same DID and page binding. Its
        // cancelled deletion says nothing about the replacement's trust.
        if (prior.owner?.signal.aborted) void refresh()
        else stopped(true)
      }
    },
    { flush: 'sync' },
  )

  async function forget() {
    if (!unsubscribe || pending.value) return false
    const { did, binding, continuityBinding, trustBinding } = account()
    // Drop private content immediately, but never let a stale page revoke
    // another tab's access using the shared continuity binding.
    if (!binding) {
      for (const invalidate of listeners.keys()) invalidate(false)
      verificationFailed.value = true
      error.value = 'forget'
      return false
    }
    const owner = new AbortController()
    // Capture the displayed revision (or the already-started initial read)
    // before waiting for verification. Never look up a new target afterwards.
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(2000)])
    const { target, finish } = begin('forget', did, binding, owner)
    let failure: Revocation['failure'] = 'verification'
    try {
      await bounded(signal, () => verifyBrowserSession(binding, signal, trustBinding))
      signal.throwIfAborted()
      failure = 'storage'
      const expected = await bounded(signal, () => Promise.resolve(target))
      await bounded(signal, () =>
        forgetBrowser(did, continuityBinding ?? binding, signal, expected),
      )
      signal.throwIfAborted()
      clearRecoverySession()
      finish()
      return true
    } catch {
      finish(owner.signal.aborted ? undefined : failure)
      return false
    }
  }

  function failed() {
    verificationFailed.value = false
    error.value = 'forget'
    // A failed write does not establish whether the next visit will reopen.
    // Preserve the saved-key controls while checking what actually persisted.
    return refresh()
  }

  // A stale document can share its successor's local credential. Close only
  // this view until the server accepts the original page's logout request.
  async function signOut(submit: () => Promise<void>) {
    const { did, binding, continuityBinding } = account()
    if (!binding || pending.value || !unsubscribe) throw Error('Sign-out unavailable')
    const { target, finish } = begin('sign-out', did, binding)
    try {
      await submit()
      const signal = AbortSignal.timeout(2000)
      const removed = await bounded(signal, async () => {
        const expected = await target
        signal.throwIfAborted()
        await forgetBrowser(did, continuityBinding ?? binding, signal, expected)
      }).then(
        () => true,
        () => false,
      )
      finish()
      return removed
    } catch (error) {
      finish('logout')
      throw error
    }
  }

  onMounted(() => {
    const inherited = revocation.value
    if (inherited?.owner && inherited.link !== linkOf(account())) inherited.owner.abort()
    unsubscribe = listenForLock(({ did, binding, forget, phase, revision: rejected, removal }) => {
      const current = account()
      if (
        current.did !== did ||
        (binding !== undefined && binding !== (current.continuityBinding ?? current.binding))
      )
        return
      if (rejected !== undefined && !(removal && rejected === credential)) {
        // A delayed denial belongs only to views using that credential.
        // Re-read storage after cleanup: a successor may already own the slot.
        for (const [invalidate, credential] of listeners) {
          if (credential?.() !== rejected) continue
          invalidate(false)
          report('none')
        }
        if (phase !== 'revoke') void refresh()
        return
      }
      for (const invalidate of listeners.keys()) invalidate(forget)
      if (pending.value === 'forget' && !forget) return
      if (pending.value !== 'forget') revision++
      if (phase === 'revoke') return
      // Older tabs can still report a pause. Never offer to retry one here.
      if (phase === 'pause-failed') void refresh()
      else if (phase === 'forget-failed') void failed()
      else stopped(forget)
    })
    if (pending.value === 'forget') {
      for (const invalidate of listeners.keys()) invalidate(false)
    } else void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
  })
  watch(
    accountSources(account),
    (_, [did, binding]) => {
      operations.value.find((item) => item.did === did && item.binding === binding)?.owner?.abort()
      credential = reading = undefined
      revision++
      locking.value = false
      error.value = undefined
      trust.value = 'checking'
      void refresh()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(() => {
    revision++
    // The operation has its own deadline. A same-document navigation only
    // releases this observer; the next one inherits the pending action.
    unsubscribe?.()
    unsubscribe = undefined
    window.removeEventListener('focus', refresh)
    window.removeEventListener('pageshow', refresh)
  })

  return {
    trust,
    saved,
    pending,
    revocation,
    dismissFailure,
    error,
    warning,
    report,
    refresh,
    lock,
    forget,
    signOut,
    onLock(invalidate: (forget: boolean) => void, credential?: () => string | undefined) {
      listeners.set(invalidate, credential)
      onBeforeUnmount(() => listeners.delete(invalidate))
    },
  }
}

export function provideBrowserTrust(account: Identity) {
  const observer = observe(account)
  provide(key, observer)
  return observer
}

export function useBrowserTrust(account: Identity) {
  return inject(key, null) ?? observe(account)
}
