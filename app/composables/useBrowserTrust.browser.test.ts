import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { poll } from '../../test/support/poll'
import { createApp, h, shallowRef } from 'vue'
import { notifyLock } from '../../src/client/library-trust'
import {
  browserTrustState,
  forgetBrowser,
  verifyBrowserSession,
  type BrowserTrustState,
} from '../../src/client/browser-access'
import { provideBrowserTrust, useBrowserTrust } from './useBrowserTrust'

vi.mock('../../src/client/browser-access', () => ({
  verifyBrowserSession: vi.fn(async () => {}),
  browserTrustState: vi.fn(),
  forgetBrowser: vi.fn(),
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(browserTrustState).mockImplementation(async (_did, _binding, _key, _link, observed) => {
    observed?.('original-revision')
    return 'automatic'
  })
})

const original = { did: 'did:plc:a', binding: 'session', keyId: 'key', trustBinding: 'link' }

function mount(isolated = false, initial = original) {
  const identity = shallowRef(initial)
  const account = () => identity.value
  const invalidate = vi.fn()
  let panel!: ReturnType<typeof useBrowserTrust>
  let shell!: ReturnType<typeof provideBrowserTrust>
  const child = {
    setup() {
      panel = useBrowserTrust(account)
      panel.onLock(invalidate)
      return () => h('p', panel.trust.value)
    },
  }
  const app = createApp({
    setup() {
      if (!isolated) shell = provideBrowserTrust(account)
      return () => h(child)
    },
  })
  app.mount(document.createElement('div'))
  let mounted = true
  function unmount() {
    if (mounted) app.unmount()
    mounted = false
  }
  onTestFinished(unmount)
  return { identity, panel, shell, invalidate, unmount }
}

test.each(['verification', 'deletion'] as const)(
  'Forget survives Back and Forward during %s without reopening or starting a second action',
  async (phase) => {
    const identity = { ...original, binding: crypto.randomUUID() }
    const first = mount(false, identity)
    const deferred = Promise.withResolvers<void>()
    if (phase === 'verification')
      vi.mocked(verifyBrowserSession).mockReturnValueOnce(deferred.promise)
    else vi.mocked(forgetBrowser).mockReturnValueOnce(deferred.promise)
    const action = first.panel.forget()
    if (phase === 'deletion') await poll(() => expect(forgetBrowser).toHaveBeenCalledOnce())
    first.unmount()
    const back = mount(false, identity)
    expect(back.shell.pending.value).toBe('forget')
    expect(await back.panel.forget()).toBe(false)
    back.unmount()
    const forward = mount(false, identity)
    window.dispatchEvent(new Event('pageshow'))
    window.dispatchEvent(new Event('focus'))
    expect(forward.panel.pending.value).toBe('forget')
    expect(forward.panel.saved.value).toBe(false)
    expect(vi.mocked(verifyBrowserSession).mock.calls[0]![1].aborted).toBe(false)
    const other = mount(false, { ...identity, binding: 'other' })
    await poll(() => expect(other.panel.saved.value).toBe(true))
    deferred.resolve()
    expect(await action).toBe(true)
    expect(verifyBrowserSession).toHaveBeenCalledOnce()
    expect(forgetBrowser).toHaveBeenCalledOnce()
    expect(forward.panel.pending.value).toBeUndefined()
    expect(forward.panel.trust.value).toBe('forgotten')
    expect(other.panel.trust.value).toBe('automatic')
  },
)

test('a failed Forget after navigation exposes retry to the replacement observer', async () => {
  const identity = { ...original, binding: crypto.randomUUID() }
  const first = mount(false, identity)
  const response = Promise.withResolvers<void>()
  vi.mocked(verifyBrowserSession).mockReturnValueOnce(response.promise)
  const action = first.shell.forget()
  first.unmount()
  const next = mount(false, identity)
  response.reject(Error('offline'))
  expect(await action).toBe(false)
  expect(next.panel.warning.value).toContain('Couldn’t verify')
  expect(next.panel.pending.value).toBeUndefined()
  expect(forgetBrowser).not.toHaveBeenCalled()
  expect(await next.panel.forget()).toBe(true)
  expect(next.shell.trust.value).toBe('forgotten')
  expect(next.shell.error.value).toBeUndefined()
})

test('sign-out stays pending across remount through server acceptance and local cleanup', async () => {
  const identity = { ...original, binding: crypto.randomUUID() }
  const first = mount(false, identity)
  const response = Promise.withResolvers<void>()
  const cleanup = Promise.withResolvers<void>()
  vi.mocked(forgetBrowser).mockReturnValueOnce(cleanup.promise)
  const action = first.shell.signOut(() => response.promise)
  first.unmount()
  const back = mount(false, identity)
  expect(back.panel.pending.value).toBe('forget')
  expect(forgetBrowser).not.toHaveBeenCalled()
  response.resolve()
  await poll(() => expect(forgetBrowser).toHaveBeenCalledOnce())
  back.unmount()
  const forward = mount(false, identity)
  expect(forward.shell.pending.value).toBe('forget')
  cleanup.resolve()
  expect(await action).toBe(true)
  expect(forward.shell.trust.value).toBe('forgotten')
})

test('one page shares one status read per refresh and rejects a superseded read', async () => {
  const { shell, panel } = mount()
  await poll(() => expect(panel.trust.value).toBe('automatic'))
  expect(browserTrustState).toHaveBeenCalledOnce()
  const slow = Promise.withResolvers<BrowserTrustState>()
  vi.mocked(browserTrustState).mockReturnValueOnce(slow.promise).mockResolvedValueOnce('paused')
  window.dispatchEvent(new Event('focus'))
  window.dispatchEvent(new Event('pageshow'))
  await poll(() => expect(shell.trust.value).toBe('paused'))
  slow.resolve('automatic')
  await slow.promise
  expect(panel.trust.value).toBe('paused')
  expect(browserTrustState).toHaveBeenCalledTimes(3)
})

test('scoped notices immediately invalidate the view, including repeated locks during a read', async () => {
  const { panel, invalidate } = mount(true)
  await poll(() => expect(panel.saved.value).toBe(true))
  const slow = Promise.withResolvers<BrowserTrustState>()
  vi.mocked(browserTrustState).mockReturnValueOnce(slow.promise)
  const read = panel.refresh()
  notifyLock({ ...original, binding: 'stale', forget: true })
  notifyLock({ ...original, did: 'did:plc:b', forget: false })
  expect(invalidate).not.toHaveBeenCalled()
  notifyLock({ ...original, forget: false })
  notifyLock({ ...original, forget: false })
  expect(invalidate.mock.calls).toEqual([[false], [false]])
  expect(panel.trust.value).toBe('paused')
  notifyLock({ ...original, forget: true })
  expect(invalidate).toHaveBeenLastCalledWith(true)
  slow.resolve('automatic')
  await read
  expect(panel.trust.value).toBe('forgotten')
  expect(panel.saved.value).toBe(false)
})

test('sign-out hides the view immediately, waits for acceptance and tolerates local cleanup failure', async () => {
  const { identity, shell, invalidate } = mount()
  const rotated = { ...original, binding: 'rotated', continuityBinding: original.binding }
  identity.value = rotated
  await poll(() => expect(shell.saved.value).toBe(true))
  const response = Promise.withResolvers<void>()
  vi.mocked(forgetBrowser).mockRejectedValueOnce(Error('Storage unavailable'))
  const result = shell.signOut(() => response.promise)
  expect(invalidate).toHaveBeenCalledWith(false)
  expect(forgetBrowser).not.toHaveBeenCalled()
  response.resolve()
  expect(await result).toBe(false)
  expect(forgetBrowser).toHaveBeenCalledWith(
    original.did,
    original.binding,
    expect.any(AbortSignal),
    'original-revision',
  )
  expect(shell.pending.value).toBeUndefined()
})

test('accepted logout finishes with a cleanup warning when storage never responds', async () => {
  const { shell } = mount()
  vi.mocked(forgetBrowser).mockReturnValueOnce(new Promise(() => {}))
  const removed = await shell.signOut(async () => {})
  expect(removed).toBe(false)
  expect(vi.mocked(forgetBrowser).mock.calls[0]![2]?.aborted).toBe(true)
  expect(shell.pending.value).toBeUndefined()
})

test.each(['verification', 'forget'] as const)(
  'stalled %s releases sign-out even if reconciliation also stalls',
  async (phase) => {
    const { shell, panel, invalidate } = mount()
    await poll(() => expect(panel.saved.value).toBe(true))
    const delayed = Promise.withResolvers<void>()
    const check = vi.mocked(verifyBrowserSession)
    const write = vi.mocked(forgetBrowser)
    if (phase === 'verification') check.mockReturnValueOnce(delayed.promise)
    else write.mockReturnValueOnce(delayed.promise)
    vi.mocked(browserTrustState).mockReturnValueOnce(new Promise(() => {}))
    const result = panel.forget()
    expect(invalidate).toHaveBeenCalledWith(false)
    expect(shell.pending.value).toBeDefined()
    expect(await result).toBe(false)
    const signal = check.mock.calls[0]![1]
    expect(signal.aborted).toBe(true)
    if (phase !== 'verification') expect(write.mock.calls[0]![2]).toBe(signal)
    expect(panel.error.value).toBe('forget')
    expect(panel.saved.value).toBe(true)
    expect(shell.pending.value).toBeUndefined()
    const submit = vi.fn(async () => {})
    vi.mocked(forgetBrowser).mockResolvedValueOnce(undefined)
    expect(await shell.signOut(submit)).toBe(true)
    expect(submit).toHaveBeenCalledOnce()
    delayed.resolve()
    await delayed.promise
    expect(forgetBrowser).toHaveBeenCalledTimes(phase === 'forget' ? 2 : 1)
  },
)

test('a late successful page check cannot authorize forgetting after an identity change', async () => {
  const { shell, identity, invalidate } = mount()
  const pending = Promise.withResolvers<void>()
  vi.mocked(verifyBrowserSession).mockReturnValueOnce(pending.promise)
  const action = shell.forget()
  expect(invalidate).toHaveBeenCalledWith(false)
  identity.value = { ...original, binding: 'rotated' }
  pending.resolve()
  expect(await action).toBe(false)
  expect(forgetBrowser).not.toHaveBeenCalled()
})

test('a rejected sign-out during the initial read restores status without deleting trust', async () => {
  const slow = Promise.withResolvers<BrowserTrustState>()
  vi.mocked(browserTrustState).mockReturnValueOnce(slow.promise)
  const { shell } = mount()
  await expect(
    shell.signOut(async () => {
      throw Error('Stale page')
    }),
  ).rejects.toThrow('Stale page')
  slow.resolve('none')
  await poll(() => expect(shell.trust.value).toBe('automatic'))
  expect(forgetBrowser).not.toHaveBeenCalled()
})

test('a failed forget keeps cleanup available and a retry is shared with the shell', async () => {
  const { shell, panel, invalidate } = mount()
  await poll(() => expect(panel.saved.value).toBe(true))
  const write = Promise.withResolvers<void>()
  vi.mocked(forgetBrowser).mockImplementationOnce(() => {
    notifyLock({ ...original, forget: false })
    return write.promise
  })
  const result = panel.forget()
  expect(invalidate).toHaveBeenCalledWith(false)
  expect(shell.pending.value).toBe('forget')
  expect(await shell.lock()).toBe(false)
  write.reject(Error('Storage unavailable'))
  expect(await result).toBe(false)
  expect(panel.error.value).toBe('forget')
  expect(panel.saved.value).toBe(true)
  expect(await panel.forget()).toBe(true)
  expect(forgetBrowser).toHaveBeenCalledWith(
    original.did,
    original.binding,
    expect.any(AbortSignal),
    'original-revision',
  )
  expect(shell.error.value).toBeUndefined()
  expect(shell.trust.value).toBe('forgotten')
})

test('a link change isolates a new operation from the previous result', async () => {
  const { identity, shell, panel } = mount()
  await poll(() => expect(shell.saved.value).toBe(true))
  const old = Promise.withResolvers<void>()
  vi.mocked(forgetBrowser).mockReturnValueOnce(old.promise)
  const deletion = shell.forget()
  await poll(() => expect(forgetBrowser).toHaveBeenCalledOnce())
  const writeSignal = vi.mocked(forgetBrowser).mock.calls[0]![2]!
  const replacement = Promise.withResolvers<BrowserTrustState>()
  vi.mocked(browserTrustState).mockReturnValueOnce(replacement.promise)
  identity.value = { ...original, trustBinding: 'new-link' }
  expect(writeSignal.aborted).toBe(true)
  expect(await deletion).toBe(false)
  expect(panel.pending.value).toBeUndefined()
  expect(panel.trust.value).toBe('checking')
  expect(browserTrustState).toHaveBeenLastCalledWith(
    original.did,
    original.binding,
    original.keyId,
    'new-link',
    expect.any(Function),
  )
  replacement.resolve('automatic')
  await poll(() => expect(panel.trust.value).toBe('automatic'))
  expect(await panel.lock()).toBe(true)
  old.resolve()
  await old.promise
  expect(shell.trust.value).toBe('automatic')
  expect(shell.error.value).toBeUndefined()
})

test.each(['verification', 'deletion', 'already changed'])(
  'a replacement observer cancels Forget on a link change during %s',
  async (phase) => {
    const account = { ...original, binding: crypto.randomUUID(), continuityBinding: 'shared' }
    const first = mount(false, account)
    await poll(() => expect(first.panel.saved.value).toBe(true))
    const stalled = Promise.withResolvers<void>()
    if (phase === 'deletion') vi.mocked(forgetBrowser).mockReturnValueOnce(stalled.promise)
    else vi.mocked(verifyBrowserSession).mockReturnValueOnce(stalled.promise)
    const action = first.panel.forget()
    if (phase === 'deletion') await poll(() => expect(forgetBrowser).toHaveBeenCalledOnce())
    first.unmount()
    const updated = { ...account, trustBinding: 'replacement' }
    const next = mount(false, phase === 'already changed' ? updated : account)
    next.identity.value = updated
    expect(vi.mocked(verifyBrowserSession).mock.calls[0]![1].aborted).toBe(true)
    expect(await action).toBe(false)
    stalled.resolve()
    await poll(() => expect(next.panel.trust.value).toBe('automatic'))
    expect(next.panel.pending.value).toBeUndefined()
    expect(next.panel.error.value).toBeUndefined()
    if (phase === 'deletion') expect(vi.mocked(forgetBrowser).mock.calls[0]![2]?.aborted).toBe(true)
    else expect(forgetBrowser).not.toHaveBeenCalled()
  },
)

test.each(['automatic', 'paused', 'none'] as const)(
  'Lock immediately clears only this view with %s trust',
  async (state) => {
    vi.mocked(browserTrustState).mockResolvedValue(state)
    const { shell, panel, invalidate } = mount()
    const sibling = mount()
    await poll(() => expect(panel.trust.value).toBe(state))
    const result = shell.lock()
    expect(invalidate).toHaveBeenCalledWith(false)
    expect(await result).toBe(true)
    expect(sibling.invalidate).not.toHaveBeenCalled()
    expect(verifyBrowserSession).not.toHaveBeenCalled()
    expect(forgetBrowser).not.toHaveBeenCalled()
    expect(panel.trust.value).toBe(state)
    expect(panel.pending.value).toBeUndefined()
  },
)

test('a remote revocation closes the view before the pause is confirmed', async () => {
  const { shell, panel, invalidate } = mount()
  await poll(() => expect(shell.trust.value).toBe('automatic'))
  notifyLock({ ...original, forget: false, phase: 'revoke' })
  expect(invalidate).toHaveBeenCalledOnce()
  expect(panel.trust.value).toBe('automatic')
  vi.mocked(browserTrustState).mockResolvedValueOnce('unavailable')
  notifyLock({ ...original, forget: false, phase: 'pause-failed' })
  await poll(() => expect(shell.trust.value).toBe('unavailable'))
  expect(panel.error.value).toBeUndefined()
  notifyLock({ ...original, forget: false, phase: 'revoke' })
  await panel.refresh()
  expect(panel.trust.value).toBe('automatic')
  notifyLock({ ...original, forget: false })
  expect(shell.trust.value).toBe('paused')
  expect(panel.error.value).toBeUndefined()
})

test('unmount detaches notice and refresh listeners and discards late results', async () => {
  const slow = Promise.withResolvers<BrowserTrustState>()
  vi.mocked(browserTrustState).mockReturnValueOnce(slow.promise)
  const invalidate = vi.fn()
  let observer!: ReturnType<typeof useBrowserTrust>
  const app = createApp({
    setup() {
      observer = useBrowserTrust(() => original)
      observer.onLock(invalidate)
      return () => null
    },
  })
  app.mount(document.createElement('div'))
  app.unmount()
  notifyLock({ ...original, forget: false })
  window.dispatchEvent(new Event('pageshow'))
  slow.resolve('automatic')
  await slow.promise
  expect(observer.trust.value).toBe('checking')
  expect(browserTrustState).toHaveBeenCalledOnce()
  expect(invalidate).not.toHaveBeenCalled()
})

test('missing sessions and teardown do not access unscoped trust', () => {
  const app = createApp({
    setup() {
      const observer = useBrowserTrust(() => ({ did: original.did }))
      return () => h('button', { onClick: observer.forget }, observer.trust.value)
    },
  })
  const root = document.createElement('div')
  app.mount(root)
  root.querySelector('button')!.click()
  app.unmount()
  window.dispatchEvent(new Event('focus'))
  expect(browserTrustState).not.toHaveBeenCalled()
  expect(forgetBrowser).not.toHaveBeenCalled()
})
