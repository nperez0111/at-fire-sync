import { expect, onTestFinished, test, vi } from 'vitest'
import { poll } from '../../test/support/poll'
import { createApp } from 'vue'
import { inspectTrust, stopTrust, trust } from '../../src/client/library-trust'
import type { PreparedUnlock } from '../../src/client/library-unlock'
import { legacyPause } from '../../test/support/legacy-pause'
import { useBrowserTrust } from './useBrowserTrust'
import { useLibraryUnlock } from './useLibraryUnlock'

const value = '1700000000000-' + 'A'.repeat(86)
const space = { trustBinding: 'b'.repeat(43) }

function fixture(did: string = `did:plc:${crypto.randomUUID()}`) {
  const account = { did, binding: 'session' }
  const draft = document.createElement('textarea')
  const open = vi.fn(async (_prepared: PreparedUnlock, _signal: AbortSignal) => {})
  const check = vi.fn(async (path: string) =>
    path === '/api/bookmarks/space-trust'
      ? Response.json(space)
      : new Response(null, { status: 204 }),
  )
  vi.stubGlobal('fetch', check)
  let browser!: ReturnType<typeof useBrowserTrust>
  let gate!: ReturnType<typeof useLibraryUnlock>
  const app = createApp({
    setup() {
      browser = useBrowserTrust(() => account)
      gate = useLibraryUnlock({ account, open }, browser, () => {
        draft.value = ''
      })
      return () => null
    },
  })
  app.mount(document.createElement('div'))
  let mounted = true
  function unmount() {
    if (mounted) app.unmount()
    mounted = false
  }
  onTestFinished(async () => {
    unmount()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await stopTrust(account.did, true)
  })
  return { account, open, check, browser, gate, draft, unmount }
}

test.each(['forget', 'sign-out'])(
  'a remounted panel stays idle and retryable after rejected %s',
  async (action) => {
    const first = fixture()
    await poll(() => expect(first.gate.busy.value).toBe(false))
    await first.gate.start('manual', value)
    const response = Promise.withResolvers<Response>()
    first.check.mockReturnValueOnce(response.promise)
    const pending =
      action === 'forget'
        ? first.browser.forget()
        : first.browser
            .signOut(async () => {
              await response.promise
            })
            .catch(() => false)
    first.unmount()
    const next = fixture(first.account.did)
    expect(next.gate.busy.value).toBe(false)
    response.reject(Error('offline'))
    expect(await pending).toBe(false)
    await poll(() => expect(next.browser.saved.value).toBe(true))
    window.dispatchEvent(new Event('focus'))
    await next.browser.refresh()
    expect(next.open).not.toHaveBeenCalled()
    expect(next.gate.busy.value).toBe(false)
    expect(next.browser.pending.value).toBeUndefined()
    if (action === 'forget') expect(await next.browser.forget()).toBe(true)
    else {
      await next.gate.start('auto')
      expect(next.gate.trusted.value).toBe(true)
    }
  },
)

test.each(['forget', 'sign-out'])(
  'delayed %s cannot delete a replacement sharing the continuity binding',
  async (action) => {
    const first = fixture()
    await poll(() => expect(first.gate.busy.value).toBe(false))
    await first.gate.start('manual', value)
    const original = await inspectTrust(first.account)
    const stalled = Promise.withResolvers<Response>()
    first.check.mockReturnValueOnce(stalled.promise)
    const pending =
      action === 'forget'
        ? first.browser.forget()
        : first.browser.signOut(async () => {
            await stalled.promise
          })
    first.unmount()
    const next = fixture(first.account.did)
    const successor = {
      ...first.account,
      binding: 'rotated',
      continuityBinding: first.account.binding,
    }
    const replacement = await trust(
      successor,
      value,
      original.revision,
      new AbortController().signal,
      original.saved!.space,
    )
    stalled.resolve(new Response(null, { status: 204 }))
    expect(await pending).toBe(false)
    if (action === 'forget') {
      await next.browser.refresh()
      expect(next.browser.saved.value).toBe(true)
      expect(await next.browser.forget()).toBe(false)
    }
    const saved = await inspectTrust(successor)
    expect(saved.revision).toBe(replacement)
    expect(saved.saved).toBeDefined()
    expect(next.open).not.toHaveBeenCalled()
  },
)

test.each(['before submit', 'during open'])(
  'a sibling enrolling %s keeps its revision and unsaved draft',
  async (when) => {
    const first = fixture()
    const sibling = fixture(first.account.did)
    await poll(() => expect(first.gate.busy.value || sibling.gate.busy.value).toBe(false))
    const pending = Promise.withResolvers<void>()
    let enrolling: Promise<void> | undefined
    if (when === 'during open') {
      first.open.mockReturnValueOnce(pending.promise)
      enrolling = first.gate.start('manual', value)
      await poll(() => expect(first.open).toHaveBeenCalledOnce())
    }
    await sibling.gate.start('manual', value)
    expect(sibling.gate.trusted.value).toBe(true)
    sibling.draft.value = 'Unsaved changes'
    const { revision } = await inspectTrust(first.account)
    pending.resolve()
    await (enrolling ?? first.gate.start('manual', value))
    expect(first.gate.ready.value).toBe(false)
    await poll(() => expect(first.browser.trust.value).toBe('automatic'))
    await first.gate.start('auto')
    expect(first.gate.trusted.value).toBe(true)
    expect((await inspectTrust(first.account)).revision).toBe(revision)
    await sibling.gate.switchView(async () => {})
    expect(sibling.gate.ready.value).toBe(true)
    expect(sibling.draft.value).toBe('Unsaved changes')
  },
)

test('a missed Forget requires a fresh submission', async () => {
  const { account, gate } = fixture()
  await poll(() => expect(gate.busy.value).toBe(false))
  await stopTrust(account.did, true)
  await gate.start('manual', value)
  expect((await inspectTrust(account)).saved).toBeUndefined()
  await gate.start('manual', value)
  expect(gate.trusted.value).toBe(true)
})

test('pagehide and cancelling a slow automatic open preserve the saved Space revision and proof', async () => {
  const { account, open, check, browser, gate } = fixture()
  await poll(() => expect(gate.busy.value).toBe(false))
  await gate.start('manual', value)
  expect(gate.ready.value).toBe(true)
  const { revision } = await inspectTrust(account)
  const [first, signal] = open.mock.calls[0]!
  window.dispatchEvent(new PageTransitionEvent('pagehide'))
  expect(signal.aborted).toBe(true)
  const pending = Promise.withResolvers<Response>()
  check.mockReturnValueOnce(pending.promise)
  window.dispatchEvent(new PageTransitionEvent('pageshow'))
  await poll(() => expect(check).toHaveBeenCalledTimes(2))
  await browser.lock()
  pending.resolve(Response.json(space))
  expect(gate.ready.value).toBe(false)
  expect((await inspectTrust(account)).revision).toBe(revision)
  await gate.start('auto')
  expect(gate.ready.value).toBe(true)
  expect(open).toHaveBeenCalledTimes(2)
  expect(open.mock.calls[1]![0].proof === first.proof).toBe(true)
  expect((await inspectTrust(account)).revision).toBe(revision)
})

test('a missed legacy pause requires a new credential', async () => {
  const { account, open, browser, gate } = fixture()
  await poll(() => expect(gate.busy.value).toBe(false))
  await gate.start('manual', value)
  const { saved } = await inspectTrust(account)
  await browser.lock()
  await legacyPause(account.did)
  const { revision } = await inspectTrust(account)
  await gate.start('manual', value)
  expect(gate.ready.value).toBe(false)
  expect(open).toHaveBeenCalledOnce()
  await gate.start('auto')
  expect(gate.ready.value).toBe(false)
  expect((await inspectTrust(account)).revision).toBe(revision)
  expect(saved?.space).toBeDefined()
  await gate.start('manual', value)
  expect(gate.trusted.value).toBe(true)
  expect((await inspectTrust(account)).paused).toBeFalsy()
})
