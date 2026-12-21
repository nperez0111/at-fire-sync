import { provideBrowserTrust } from '../../composables/useBrowserTrust'
import type { LibraryPreview } from '../../../src/client/library/unlock'
import { beforeEach, expect, test, vi } from 'vitest'
import { poll } from '../../../test/support/poll'
import { viewport } from '../../../test/support/mount-browser'
import { page } from 'vitest/browser'
import { createApp, h, nextTick, ref } from 'vue'
import { legacyPause } from '../../../test/support/legacy-pause'
import { derive } from '../../../src/client/keys.js'
import { createSession } from '../../../src/client/library/session'
import { createLibraryCache } from '../../../src/client/library-cache'
import {
  LibraryAccessError,
  scopedOptions,
  type PreparedUnlock,
} from '../../../src/client/library-unlock'
import { wrap } from '../../../src/client/passkey.js'
import {
  inspectTrust,
  notifyLock,
  stopTrust,
  trust,
  unseal,
  type LibraryAccount,
} from '../../../src/client/library-trust'
import { browserTrustState, forgetBrowser } from '../../../src/client/browser-access'
import Confirmation from '../settings/Confirmation.vue'
import Panel from './Panel.vue'

const value = '1700000000000-' + 'A'.repeat(86)
const libraryChannel = 'at-fire-sync:library'
let account: LibraryAccount
let authorized: boolean
let hosts: Set<() => void>

beforeEach(async () => {
  hosts = new Set()
  const { kid } = await derive(value.match(/^(\d+)-(.+)$/))
  account = {
    did: `did:plc:${crypto.randomUUID()}`,
    binding: 'session',
    trustBinding: 'link',
    keyId: kid,
  }
  authorized = true
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/passkey/load') return Response.json({ did: account.did, entries: [] })
    const headers = new Headers(init.headers)
    const ok =
      path === '/api/bookmarks/session' &&
      authorized &&
      headers.get('x-account-binding') === account.binding &&
      headers.get('x-trust-binding') === (account.trustBinding ?? null)
    return new Response(null, { status: ok ? 204 : 403 })
  })
  return async () => {
    for (const dispose of hosts) dispose()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    await forgetBrowser(account.did)
  }
})

function mount(options: { title?: string; collection?: string; preview?: LibraryPreview } = {}) {
  const open = vi.fn(async (_prepared: PreparedUnlock, _signal: AbortSignal) => {})
  const root = document.createElement('div')
  document.body.append(root)
  const current = ref(account)
  const panel = ref<InstanceType<typeof Panel>>()
  const cleanup = vi.fn()
  let browser!: ReturnType<typeof provideBrowserTrust>
  const app = createApp({
    setup() {
      browser = provideBrowserTrust(() => current.value)
    },
    render: () =>
      h(
        Panel,
        {
          ref: panel,
          title: 'Bookmarks',
          ...options,
          account: current.value,
          open,
          onLock: cleanup,
        },
        {
          default: ({ trusted, previewing }: { trusted: boolean; previewing: boolean }) => [
            h('p', previewing ? 'Cached view' : 'Private data'),
            trusted || previewing
              ? null
              : h('button', { onClick: () => panel.value?.lock() }, 'Lock'),
          ],
        },
      ),
  })
  app.mount(root)
  function dispose() {
    app.unmount()
    root.remove()
    hosts.delete(dispose)
  }
  hosts.add(dispose)
  const input = () => root.querySelector<HTMLInputElement>('#backup')
  const checkbox = () => root.querySelector<HTMLInputElement>('input[type=checkbox]')
  const button = (text: string) =>
    [...root.querySelectorAll('button')].find((el) => el.textContent?.includes(text))
  const visible = () => root.textContent?.includes('Private data')
  const opened = (options?: { timeout: number }) =>
    poll(() => expect(visible()).toBe(true), options)
  const entry = async () => {
    await nextTick()
    await poll(() => expect(input()?.readOnly ?? button('Try again')?.disabled).toBe(false))
  }
  const continueUnlock = () => root.querySelector<HTMLButtonElement>('#unlock')!.click()
  async function submit(raw = value) {
    await entry()
    input()!.value = raw
    continueUnlock()
  }
  async function unlock() {
    await submit()
    await opened()
  }
  async function expectEnrollmentRejected(raw = value) {
    await submit(raw)
    await entry()
    expect(visible()).toBe(false)
    expect(await trusted()).toBe(false)
  }
  function deferOpen() {
    const pending = Promise.withResolvers<void>()
    open.mockReturnValueOnce(pending.promise)
    return pending
  }
  return {
    root,
    browser,
    get prepared() {
      return open.mock.calls[0]![0]
    },
    get signal() {
      return open.mock.calls[0]![1]
    },
    current,
    panel: panel.value!,
    open,
    deferOpen,
    cleanup,
    dispose,
    input,
    checkbox,
    button,
    visible,
    opened,
    continueUnlock,
    entry,
    submit,
    unlock,
    expectEnrollmentRejected,
  }
}

async function unlockTab(options?: Parameters<typeof mount>[0]) {
  const tab = mount(options)
  await tab.unlock()
  return tab
}

async function autoOpen(options?: Parameters<typeof mount>[0]) {
  const tab = mount(options)
  await tab.opened()
  return tab
}

async function trusted(overrides: Partial<LibraryAccount> = {}) {
  const { did, binding, keyId, trustBinding } = account
  return !!(await inspectTrust({ did, binding, keyId, trustBinding, ...overrides })).saved
}

function rotateBinding(binding = 'rotated') {
  const continuityBinding = account.binding
  account = { ...account, continuityBinding, binding }
  return continuityBinding
}

async function rotateOpenSession() {
  const first = await unlockTab()
  const { revision } = await inspectTrust(account)
  const original = rotateBinding()
  return { first, revision, original }
}

function expectSavedKeyRemoved() {
  return poll(async () => expect((await inspectTrust(account)).saved).toBeUndefined())
}

const trustState = () =>
  browserTrustState(account.did, account.binding, account.keyId, account.trustBinding)

async function previouslyPaused() {
  await legacyPause(account.did)
  notifyLock({
    did: account.did,
    binding: account.continuityBinding ?? account.binding,
    forget: false,
  })
  await nextTick()
}

test.each([
  { title: 'Bookmarks', message: 'Opening bookmarks…' },
  { title: 'Zen Spaces', message: 'Opening Zen Spaces…' },
  { title: 'History', collection: 'history', message: 'Opening history…' },
  { title: 'Collection inspector', collection: 'history', message: 'Opening records…' },
])(
  '$title announces automatic opening without flashing credentials',
  async ({ title, collection, message }) => {
    await trust(account, value, undefined, new AbortController().signal)
    const tab = mount({ title, collection })
    const pending = tab.deferOpen()
    expect(tab.root.querySelector('[role=status]')?.textContent?.trim()).toBe(
      'Checking saved access…',
    )
    expect(tab.root.querySelector('input')).toBeNull()
    const forms: Element[] = []
    const observer = new MutationObserver((changes) => {
      for (const change of changes)
        for (const node of change.addedNodes)
          if (node instanceof Element && (node.matches('input') || node.querySelector('input')))
            forms.push(node)
    })
    observer.observe(tab.root, { childList: true, subtree: true })
    try {
      await expect.element(page.getByRole('status')).toHaveTextContent(message)
      expect(tab.root.querySelector('.intro, img')).toBeNull()
      await poll(() => expect(tab.root.querySelector('svg[aria-hidden="true"]')).toBeVisible())
      await expect.element(page.getByRole('button', { name: 'Cancel' })).toBeEnabled()
      await poll(() => expect(tab.open).toHaveBeenCalledOnce())
      pending.resolve()
      await tab.opened()
      expect(tab.root.querySelector('[role=status], svg')).toBeNull()
      expect(forms).toHaveLength(0)
    } finally {
      observer.disconnect()
    }
  },
)

test('manual submission gives immediate feedback and keeps the cleared input mounted while opening', async () => {
  const tab = mount()
  await tab.entry()
  const input = tab.input()!
  const pending = tab.deferOpen()
  input.value = value
  tab.continueUnlock()
  await nextTick()
  expect(tab.root.querySelector('[role=status]')).toHaveTextContent('Unlocking…')
  expect(tab.root.querySelector('svg[aria-hidden="true"]')).toBeVisible()
  expect(tab.button('Cancel')).toBeVisible()
  expect(tab.input()).toBe(input)
  expect(input.value).toBe('')
  expect(input.getClientRects()).toHaveLength(0)
  await poll(() => expect(tab.open).toHaveBeenCalledOnce())
  pending.resolve()
  await tab.opened()
})

test.each([
  {
    title: 'Collection inspector',
    collection: 'history',
    description: 'Inspect records in your history collection.',
  },
  { title: 'Zen Spaces', description: 'Browse your synced Zen spaces and live tabs.' },
  { title: 'Bookmarks', description: 'Browse and edit your synced Firefox bookmarks.' },
])('$title shows the destination without account identity', async ({ description, ...options }) => {
  const tab = mount(options)
  await tab.entry()
  expect(tab.root.textContent).not.toContain('Account DID')
  expect(tab.root.textContent).not.toContain(account.did)
  expect(tab.root.innerText).toContain(description)
  expect(tab.button('Continue')).toBeDefined()
})

test('the decorative illustration shares the heading row and yields space on short screens', async () => {
  const tab = mount()
  await viewport(1024, 800)
  await tab.entry()
  const art = tab.root.querySelector<HTMLImageElement>('img')!
  expect(art.getAttribute('alt')).toBe('')
  await poll(() => expect(art.naturalWidth).toBeGreaterThan(0))
  const heading = tab.root.querySelector('h1')!.getBoundingClientRect()
  const bounds = art.getBoundingClientRect()
  expect(bounds.width).toBeGreaterThanOrEqual(64)
  expect(bounds.width).toBeLessThanOrEqual(96)
  expect(bounds.left).toBeGreaterThanOrEqual(heading.right)
  expect(bounds.top).toBeLessThan(heading.bottom)
  await page.viewport(375, 560)
  expect(art.getClientRects()).toHaveLength(0)
  expect(tab.root.innerText).toContain('Browse and edit your synced Firefox bookmarks.')
  expect(tab.input()?.getBoundingClientRect().top).toBeLessThan(window.innerHeight)
})

test('explains saved access without a preference and requires a credential after a legacy pause', async () => {
  const tab = mount()
  await tab.entry()
  expect(tab.checkbox()).toBeNull()
  expect(tab.root.innerText).toContain('Anyone using')
  await tab.unlock()
  await previouslyPaused()
  await tab.entry()
  expect(tab.button('Resume')).toBeUndefined()
  await tab.submit()
  await poll(async () => expect(await trustState()).toBe('automatic'))
})

function confirm(originalBinding?: string) {
  const root = document.createElement('div')
  const app = createApp(Confirmation, { did: account.did, originalBinding, label: 'Delete' })
  app.mount(root)
  hosts.add(() => app.unmount())
  return root
}

function observeNotices() {
  const channel = new BroadcastChannel(libraryChannel)
  hosts.add(() => channel.close())
  return channel
}

test('confirmation locks the revoked session in other tabs and forgets its key before submission', async () => {
  const tab = await unlockTab()
  const notices: boolean[] = []
  observeNotices().onmessage = ({ data }) => {
    if (data.did === account.did && data.binding === account.binding) notices.push(data.forget)
  }
  confirm(account.binding)
  expect(tab.signal.aborted).toBe(true)
  await poll(() => expect(notices).toEqual([false, true]))
  expect(tab.visible()).toBe(false)
  expect(await trusted()).toBe(false)
})

test('missing and stale confirmation bindings preserve a newer session and its automatic unlock', async () => {
  const tab = await unlockTab()
  confirm()
  confirm('')
  confirm('older-session')
  expect(tab.signal.aborted).toBe(false)
  await autoOpen()
  expect(tab.visible()).toBe(true)
  expect(await trusted()).toBe(true)
})

test('inaccessible storage cannot block the confirmation form or local lock', async () => {
  const tab = await unlockTab()
  vi.stubGlobal('indexedDB', undefined)
  const root = confirm(account.binding)
  await tab.entry()
  expect(tab.visible()).toBe(false)
  expect(root.querySelector<HTMLInputElement>('#confirm')?.disabled).toBe(false)
  expect(root.querySelector<HTMLButtonElement>('button')?.disabled).toBe(false)
})

test('only a successful load with a matching key can enroll; restart, lock, resume and forget span tabs', async () => {
  const first = mount()
  await first.expectEnrollmentRejected(value.replace('-A', '-B'))
  expect(first.open).not.toHaveBeenCalled()
  first.open.mockRejectedValueOnce(new LibraryAccessError('Snapshot missing'))
  await first.expectEnrollmentRejected()
  expect(first.root.textContent).toContain('Snapshot missing')
  await first.unlock()
  const { saved } = await inspectTrust(account)
  expect(saved?.key.extractable).toBe(false)
  await expect(unseal({ ...account, trustBinding: 'changed' }, saved!)).rejects.toThrow()
  expect(new TextDecoder().decode(saved?.ciphertext)).not.toContain(value)
  expect(JSON.stringify(localStorage)).not.toContain(value)
  first.dispose()
  const second = await autoOpen()
  expect(second.button('Pause')).toBeUndefined()
  expect(second.prepared.root.keyId).toBe(account.keyId)
  await forgetBrowser(account.did, 'stale-session')
  expect(second.visible()).toBe(true)
  expect((await inspectTrust(account)).paused).toBeFalsy()
  await previouslyPaused()
  await second.entry()
  expect(second.signal.aborted).toBe(true)
  expect(await trusted()).toBe(true)
  const third = mount()
  await third.entry()
  expect(third.open).not.toHaveBeenCalled()
  await third.unlock()
  expect(third.button('Pause')).toBeUndefined()
  await forgetBrowser(account.did, 'stale-session')
  expect(await trusted()).toBe(true)
  await forgetBrowser(account.did, account.binding)
  await third.entry()
  expect(await trusted()).toBe(false)
  expect(third.button('Resume')).toBeUndefined()
})

test('session revocation prevents enrollment and restored pages verify authority before decrypting', async () => {
  const tab = mount()
  authorized = false
  await tab.expectEnrollmentRejected()
  authorized = true
  await tab.unlock()
  expect(await trusted({ binding: 'other' })).toBe(false)
  expect(await trusted({ trustBinding: 'new-link' })).toBe(false)
  expect(await trusted({ trustBinding: undefined })).toBe(false)
  expect(await trusted({ keyId: 'new-key' })).toBe(false)
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
  await nextTick()
  expect(tab.visible()).toBe(false)
  authorized = false
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  tab.open.mockClear()
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  await tab.entry()
  expect(tab.root.textContent).toContain('sign-in')
  expect(decrypt).not.toHaveBeenCalled()
  expect(tab.open).not.toHaveBeenCalled()
})

const opaque = 'b'.repeat(43)
const verifiedSpace = () => Response.json({ trustBinding: opaque })
const unavailable = () => new Response(null, { status: 503 })

function stalePage() {
  return new Response(null, { status: 403, headers: { 'X-AT-Sync-Error': 'stale_session' } })
}

function existingSpace() {
  const keyId = account.keyId!
  account = { did: account.did, binding: account.binding }
  const check = vi.fn(async (_path: string, _init: RequestInit) => verifiedSpace())
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    path === '/api/bookmarks/session'
      ? Promise.resolve(new Response(null, { status: 204 }))
      : check(path, init),
  )
  function deferCheck() {
    const pending = Promise.withResolvers<Response>()
    check.mockReturnValueOnce(pending.promise)
    return pending
  }
  return { check, keyId, deferCheck }
}

test('existing Space enrollment requires a successful open and a live binding', async () => {
  const { check, keyId, deferCheck } = existingSpace()
  const tab = mount()
  await tab.entry()
  tab.open.mockRejectedValueOnce(new LibraryAccessError('Key mismatch'))
  await tab.expectEnrollmentRejected()
  expect(check).not.toHaveBeenCalled()
  const pending = deferCheck()
  await tab.submit()
  await poll(() => expect(check).toHaveBeenCalledOnce())
  expect(tab.open).toHaveBeenCalledTimes(2)
  expect(tab.visible()).toBe(false)
  expect(await trusted()).toBe(false)
  expect(check).toHaveBeenCalledWith(
    '/api/bookmarks/space-trust',
    expect.objectContaining({
      method: 'POST',
      cache: 'no-store',
      mode: 'same-origin',
      redirect: 'error',
      headers: { 'x-account-binding': account.binding, 'content-type': 'application/json' },
      body: JSON.stringify({ keyId }),
    }),
  )
  pending.resolve(verifiedSpace())
  await tab.opened()
  const { saved } = await inspectTrust(account)
  expect(saved?.key.extractable).toBe(false)
  expect(JSON.stringify(saved)).not.toContain(value.slice(14))
  expect(JSON.stringify(saved)).not.toContain(tab.open.mock.calls[1]![0].proof)
  expect(await trusted({ binding: 'other' })).toBe(false)
  expect(await trusted({ keyId, trustBinding: opaque })).toBe(false)
  await expect(
    unseal(account, { ...saved!, space: { keyId, trustBinding: 'c'.repeat(43) } }),
  ).rejects.toThrow()
  await expect(unseal({ ...account, binding: 'different' }, saved!)).rejects.toThrow()
  tab.dispose()
  check.mockClear()
  const restored = await autoOpen()
  expect(await restored.panel.switchView(async () => {})).toBe(true)
  expect(check).toHaveBeenCalledTimes(4)
  await previouslyPaused()
  expect(await trustState()).toBe('paused')
  await restored.unlock()
  for (const [path, init] of check.mock.calls.slice(0, 4)) {
    expect(path).toBe('/api/bookmarks/space-trust')
    expect(JSON.parse(String(init.body))).toEqual({ keyId, trustBinding: opaque })
  }
  expect(JSON.parse(String(check.mock.calls.at(-1)![1].body))).toEqual({ keyId })
  await forgetBrowser(account.did, account.binding)
  expect(await trusted()).toBe(false)
  expect(restored.visible()).toBe(false)
})

function changedSpace(status: number) {
  return Response.json({ trustBinding: 'c'.repeat(43) }, { status })
}

test.each([
  { reason: 'denied', response: () => changedSpace(403), outcome: 'forget' },
  { reason: 'conflict', response: () => changedSpace(409), outcome: 'forget' },
  { reason: 'different binding', response: () => changedSpace(200), outcome: 'forget' },
  { reason: 'stale page', response: stalePage, outcome: 'keep' },
  { reason: 'offline', response: () => changedSpace(503), outcome: 'retry' },
  { reason: 'offline at final check', response: unavailable, outcome: 'retry', final: true },
])('Space auto-open hides data on $reason: $outcome', async ({ response, outcome, final }) => {
  const { check } = existingSpace()
  const first = await unlockTab()
  first.dispose()
  const { revision } = await inspectTrust(account)
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  if (final) check.mockResolvedValueOnce(verifiedSpace())
  check.mockResolvedValueOnce(response())
  const tab = mount()
  await tab.entry()
  expect(tab.visible()).toBe(false)
  if (final) {
    expect(tab.open).toHaveBeenCalledOnce()
    expect(tab.signal.aborted).toBe(true)
  } else {
    expect(tab.open).not.toHaveBeenCalled()
    expect(decrypt).not.toHaveBeenCalled()
  }
  if (outcome === 'retry') {
    expect(await trusted()).toBe(true)
    tab.button('Try again')!.click()
    await tab.opened()
  } else {
    expect(tab.root.textContent).toContain('sign-in')
  }
  if (outcome === 'forget') await poll(async () => expect(await trusted()).toBe(false))
  else expect((await inspectTrust(account)).revision).toBe(revision)
})

test('Space resume verifies before decrypt and rejects a different recovered key ID', async () => {
  const { check, keyId } = existingSpace()
  const wrong = value.replace('-A', '-B')
  await trust(account, wrong, undefined, new AbortController().signal, {
    keyId,
    trustBinding: opaque,
  })
  const tab = mount()
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  check.mockResolvedValueOnce(unavailable())
  await tab.entry()
  expect(decrypt).not.toHaveBeenCalled()
  tab.button('Try again')!.click()
  await poll(async () => expect(await trusted()).toBe(false))
  expect(tab.open).not.toHaveBeenCalled()
})

function snapshotFor(collection: string) {
  return {
    version: 3,
    collection,
    modified: 1,
    crypto: 1,
    keys: { id: 'keys', modified: 1, payload: 'encrypted keys' },
    hasZen: false,
    meta: null,
    count: 1,
    records: [{ id: 'one', modified: 1, payload: 'ciphertext' }],
  }
}

test('enrollment invalidation drops only the staged collection and forwards subsequent invalidation', async () => {
  const tab = mount()
  const bookmarks = snapshotFor('bookmarks')
  const spaces = snapshotFor('spaces')
  tab.open.mockImplementationOnce(async ({ cache }) => {
    await cache!.write('bookmarks', bookmarks)
    await cache!.write('spaces', spaces)
    await cache!.invalidate!('bookmarks')
  })
  await tab.unlock()
  const cache = tab.prepared.cache!
  expect(await cache.read('spaces')).toEqual(spaces)
  expect(await cache.read('bookmarks')).toBeUndefined()
  await cache.write('bookmarks', bookmarks)
  expect(await cache.read('bookmarks')).toEqual(bookmarks)
  await cache.invalidate!('spaces')
  tab.dispose()
  const restored = await autoOpen()
  const live = restored.prepared.cache!
  expect(await live.read('spaces')).toBeUndefined()
  expect(await live.read('bookmarks')).toEqual(bookmarks)
})

test('only committed Space trust enables snapshots, including after same-DID reauthentication', async () => {
  const { check, deferCheck } = existingSpace()
  const tab = mount()
  const snapshot = snapshotFor('bookmarks')
  const stored = Promise.withResolvers<void>()
  tab.open.mockImplementationOnce(async ({ cache }) => {
    await cache!.write('bookmarks', snapshot)
    stored.resolve()
  })
  const pending = deferCheck()
  await tab.submit()
  await stored.promise
  const cache = tab.prepared.cache!
  expect(await cache.read('bookmarks')).toBeUndefined()
  expect(await trusted()).toBe(false)
  pending.resolve(verifiedSpace())
  await tab.opened()
  await poll(async () => expect(await cache.read('bookmarks')).toEqual(snapshot))
  tab.dispose()
  const continuityBinding = rotateBinding()
  check.mockClear()
  let restored: unknown
  const again = await autoOpen({
    async preview({ cache }) {
      restored = await cache.read('bookmarks')
      return !!restored
    },
  })
  expect(restored).toEqual(snapshot)
  for (const [, init] of check.mock.calls)
    expect(new Headers(init.headers).get('x-account-binding')).toBe('rotated')
  const { prepared } = again
  expect(prepared.binding).toBe('rotated')
  expect(await prepared.cache?.read('bookmarks')).toEqual(snapshot)
  await previouslyPaused()
  expect((await inspectTrust(account)).paused).toBe(true)
  expect(await prepared.cache?.read('bookmarks')).toBeUndefined()
  confirm(continuityBinding)
  await expectSavedKeyRemoved()
})

test('linked trust survives a page binding rotation without using the previous session for live checks', async () => {
  const tab = await unlockTab()
  tab.dispose()
  rotateBinding()
  const restored = await autoOpen()
  expect(restored.prepared.binding).toBe('rotated')
  await restored.panel.lock()
  void restored.browser.forget()
  await expectSavedKeyRemoved()
})

test('a failed enrollment drops staged snapshots and allows a manual retry', async () => {
  const { check } = existingSpace()
  check.mockResolvedValueOnce(unavailable())
  const tab = mount()
  tab.open.mockImplementationOnce(async ({ cache }) => {
    await cache!.write('spaces', { records: ['first attempt'] })
  })
  await tab.expectEnrollmentRejected()
  const [first, signal] = tab.open.mock.calls[0]!
  expect(signal.aborted).toBe(true)
  await tab.unlock()
  await first.cache!.write('spaces', { records: ['late attempt'] })
  expect(await tab.open.mock.calls[1]![0].cache!.read('spaces')).toBeUndefined()
})

async function previewFixture() {
  const { keyId } = existingSpace()
  const space = { keyId, trustBinding: opaque }
  await trust(account, value, undefined, new AbortController().signal, space)
  rotateBinding('live')
  const gate = Promise.withResolvers<Response>()
  const remote = Promise.withResolvers<Response>()
  const final = Promise.withResolvers<Response>()
  const session = vi.fn((_init: RequestInit) => gate.promise)
  const full = vi.fn(async () => (await final.promise).clone()).mockReturnValueOnce(remote.promise)
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    path === '/api/bookmarks/session' ? session(init) : full(),
  )
  const preview = vi.fn<LibraryPreview>(async () => true)
  const tab = mount({ preview })
  await poll(() => expect(session).toHaveBeenCalledOnce())
  expect(full).toHaveBeenCalledOnce()
  const headers = new Headers(session.mock.calls[0]![0].headers)
  expect(headers.get('x-library-preview')).toBe('1')
  expect(headers.get('x-account-binding')).toBe('live')
  expect(headers.has('x-trust-binding')).toBe(false)
  expect(headers.has('x-sync-proof')).toBe(false)
  const allow = () => gate.resolve(new Response(null, { status: 204 }))
  async function verifyRemote() {
    remote.resolve(verifiedSpace())
    await poll(() => expect(full).toHaveBeenCalledTimes(2))
  }
  function verifyAll() {
    remote.resolve(verifiedSpace())
    final.resolve(verifiedSpace())
  }
  return { tab, preview, gate, remote, final, full, allow, verifyRemote, verifyAll }
}

async function displayedPreview() {
  const fixture = await previewFixture()
  const { tab, preview, allow } = fixture
  expect(preview).not.toHaveBeenCalled()
  allow()
  await poll(() => expect(tab.root.innerText).toContain('Cached view'))
  const [input, signal] = preview.mock.calls[0]!
  expect(Object.keys(input).sort()).toEqual(['cache', 'root'])
  expect(Object.keys(input.cache)).toEqual(['read'])
  expect(tab.root.querySelector('[role=status], svg, input')).toBeNull()
  expect(tab.open).not.toHaveBeenCalled()
  expect(tab.visible()).toBe(false)
  return { ...fixture, signal }
}

test.each(['hit', 'miss'])(
  'a cache %s shares its reader and lifetime with the live view through final verification',
  async (result) => {
    const fixture = result === 'hit' ? await displayedPreview() : await previewFixture()
    const { tab, preview, allow, verifyRemote, final } = fixture
    if (result === 'miss') {
      preview.mockResolvedValueOnce(false)
      allow()
    }
    const node = tab.root.querySelector('p')
    await verifyRemote()
    const [input, signal] = preview.mock.calls[0]!
    expect(tab.signal).toBe(signal)
    expect(tab.prepared.cache).toBe(input.cache)
    expect(tab.prepared.root.keyId).toBe(input.root.keyId)
    if (result === 'hit') expect(tab.root.innerText).toContain('Cached view')
    else expect(tab.root.innerText).not.toContain('Cached view')
    expect(tab.visible()).toBe(false)
    final.resolve(verifiedSpace())
    await tab.opened()
    if (result === 'hit') expect(tab.root.querySelector('p')).toBe(node)
    expect(signal.aborted).toBe(false)
  },
)

test('a stale preview gate never unseals a key even if full verification wins', async () => {
  const { tab, preview, gate, remote } = await previewFixture()
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  remote.resolve(verifiedSpace())
  gate.resolve(stalePage())
  await tab.entry()
  expect(decrypt).not.toHaveBeenCalled()
  expect(preview).not.toHaveBeenCalled()
  expect(tab.open).not.toHaveBeenCalled()
  expect((await inspectTrust(account)).saved).toBeDefined()
})

function stallPreview(fixture: Awaited<ReturnType<typeof previewFixture>>) {
  const late = Promise.withResolvers<boolean>()
  fixture.preview.mockReturnValueOnce(late.promise)
  fixture.allow()
  return late
}

test.each(['timeout', 'Space failure and retry'])(
  'a late preview cannot replace the verified live view after %s',
  async (scenario) => {
    const fixture = await previewFixture()
    const { tab, preview, remote, final } = fixture
    const late = stallPreview(fixture)
    if (scenario === 'timeout') fixture.verifyAll()
    else preview.mockResolvedValueOnce(false)
    await poll(() => expect(preview).toHaveBeenCalledOnce())
    const [input, lifetime, child] = preview.mock.calls[0]!
    if (scenario === 'timeout') {
      expect(Object.keys(input.cache)).toEqual(['read'])
      await tab.opened({ timeout: 5000 })
      expect(child.aborted).toBe(true)
      expect(tab.signal.aborted).toBe(false)
      expect(tab.signal).toBe(lifetime)
      expect(tab.prepared.cache).toBe(input.cache)
    } else {
      remote.resolve(unavailable())
      await tab.entry()
      expect(lifetime.aborted).toBe(true)
      final.resolve(verifiedSpace())
      tab.button('Try again')!.click()
      await tab.opened()
    }
    late.resolve(true)
    await new Promise(requestAnimationFrame)
    expect(tab.root.innerText).not.toContain('Cached view')
    expect(tab.visible()).toBe(true)
    if (scenario === 'timeout') expect(tab.cleanup).not.toHaveBeenCalled()
    else expect(tab.open).toHaveBeenCalledOnce()
  },
)

test('a timed-out Firefox decode hands off to the live bookmark source without a second local decode', async () => {
  const snapshot = snapshotFor('bookmarks')
  const revision = await trust(account, value, undefined, new AbortController().signal)
  if (!revision) throw Error('Missing fixture revision')
  const disk = createLibraryCache(account, revision, new AbortController().signal)
  await disk.write('bookmarks', snapshot)
  const requests = fetch
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path.endsWith('/info/collections'))
      return Response.json(
        { crypto: 1, bookmarks: 1 },
        {
          headers: { 'X-AT-Sync-Revision': 'current', 'X-Bookmark-Count': '1' },
        },
      )
    if (path.includes('/storage/crypto?')) return Response.json([snapshot.keys])
    if (path.includes('/storage/bookmarks?')) return Response.json(snapshot.records)
    return requests(path, init)
  })
  const session = createSession(
    {},
    () => {},
    () => {},
  )
  const stalled = Promise.withResolvers<unknown>()
  const decode = vi.fn(() => stalled.promise)
  const encrypt = async (): Promise<never> => {
    throw Error('Unexpected write')
  }
  const tab = mount({
    preview(input, lifetime, previewSignal) {
      vi.spyOn(input.root, 'openKeys').mockResolvedValue({ decrypt: decode, encrypt })
      return session.preview(input, lifetime, previewSignal)
    },
  })
  const liveKeys = vi.fn(async () => ({
    decrypt: async () => ({ id: 'one', type: 'folder', title: 'Live', children: [] }),
    encrypt,
  }))
  tab.open.mockImplementationOnce(async (prepared, lifetime) => {
    vi.spyOn(prepared.root, 'openKeys').mockImplementation(liveKeys)
    await session.open(prepared, lifetime)
  })
  try {
    await poll(() => expect(decode).toHaveBeenCalledOnce())
    await tab.opened({ timeout: 5000 })
    expect(liveKeys).toHaveBeenCalledOnce()
  } finally {
    stalled.resolve(undefined)
    session.dispose()
  }
})

test('an expired displayed preview hides without cancelling ongoing live verification', async () => {
  const { tab, verifyAll } = await displayedPreview()
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
  window.dispatchEvent(new Event('focus'))
  await nextTick()
  expect(tab.root.innerText).not.toContain('Cached view')
  verifyAll()
  await tab.opened()
  expect(tab.cleanup).not.toHaveBeenCalled()
})

test.each(['remote', 'final', 'pagehide', 'switch', 'forget'] as const)(
  'preview is revoked by %s and a late success cannot reveal private data',
  async (failure) => {
    const { tab, signal, remote, final, verifyRemote, verifyAll } = await displayedPreview()
    if (failure === 'remote') remote.resolve(unavailable())
    if (failure === 'final') {
      await verifyRemote()
      final.resolve(unavailable())
    }
    if (failure === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'))
    if (failure === 'switch') expect(await tab.panel.switchView(async () => {})).toBe(false)
    if (failure === 'forget') await forgetBrowser(account.did, account.continuityBinding)
    await poll(() => expect(signal.aborted).toBe(true))
    verifyAll()
    await nextTick()
    expect(tab.root.innerText).not.toContain('Cached view')
    expect(tab.visible()).toBe(false)
    expect(tab.open).toHaveBeenCalledTimes(failure === 'final' ? 1 : 0)
    expect(!!(await inspectTrust(account)).saved).toBe(failure !== 'forget')
  },
)

test('a revision lost while decoding a preview never opens the slot', async () => {
  const fixture = await previewFixture()
  const { tab, preview } = fixture
  const result = stallPreview(fixture)
  await poll(() => expect(preview).toHaveBeenCalledOnce())
  await legacyPause(account.did)
  result.resolve(true)
  await tab.entry()
  expect(tab.open).not.toHaveBeenCalled()
  expect(tab.root.innerText).not.toContain('Cached view')
  expect(preview.mock.calls[0]![1].aborted).toBe(true)
})

test('linked previews require the link binding; cache failure still permits a live open', async () => {
  await trust(account, value, undefined, new AbortController().signal)
  const request = vi.fn(fetch)
  vi.stubGlobal('fetch', request)
  const preview = vi.fn<LibraryPreview>(async () => {
    throw Error('Bad cache')
  })
  const tab = await autoOpen({ preview })
  const headers = request.mock.calls
    .map(([, init]) => new Headers(init?.headers))
    .find((h) => h.get('x-library-preview') === '1')
  expect(headers?.get('x-trust-binding')).toBe(account.trustBinding)
  expect(preview).toHaveBeenCalledOnce()
  expect(tab.open).toHaveBeenCalledOnce()
})

test('inspector, temporary access and legacy Resume skip previews', async () => {
  const preview = vi.fn<LibraryPreview>(async () => true)
  const tab = await unlockTab({ preview })
  tab.dispose()
  const inspector = await autoOpen({ preview, collection: 'history' })
  inspector.dispose()
  await legacyPause(account.did)
  const paused = mount({ preview })
  await paused.entry()
  await paused.unlock()
  expect(preview).not.toHaveBeenCalled()
})

test('confirmed revocation immediately withdraws a sibling preview before storage cleanup', async () => {
  const { tab, signal, remote, full } = await displayedPreview()
  full.mockResolvedValueOnce(verifiedSpace()).mockResolvedValueOnce(verifiedSpace())
  const sibling = await autoOpen()
  sibling.prepared.onRevoked!()
  expect(signal.aborted).toBe(true)
  expect(tab.cleanup).toHaveBeenCalledOnce()
  remote.resolve(verifiedSpace())
  await nextTick()
  expect(tab.root.innerText).not.toContain('Cached view')
  expect(tab.button('Try again')).toBeUndefined()
  await expectSavedKeyRemoved()
  expect(tab.open).not.toHaveBeenCalled()
  expect(tab.button('Try again')).toBeUndefined()
})

test('a late Space denial cannot delete or lock a replacement credential', async () => {
  const { check, keyId, deferCheck } = existingSpace()
  const first = await unlockTab()
  const pending = deferCheck()
  const switching = first.panel.switchView(async () => {})
  const { revision } = await inspectTrust(account)
  const replacement = await trust(account, value, revision, new AbortController().signal, {
    keyId,
    trustBinding: 'c'.repeat(43),
  })
  check.mockImplementation(async () => Response.json({ trustBinding: 'c'.repeat(43) }))
  const successor = await autoOpen()
  pending.resolve(new Response(null, { status: 409 }))
  expect(await switching).toBe(false)
  expect((await inspectTrust(account)).revision).toBe(replacement)
  expect(await trusted()).toBe(true)
  expect(successor.visible()).toBe(true)
  expect(successor.cleanup).not.toHaveBeenCalled()
  expect(successor.signal.aborted).toBe(false)
})

test('a stale tab closes locally but cannot forget its reauthenticated successor', async () => {
  const { first, revision, original } = await rotateOpenSession()
  const successor = await autoOpen()
  const pending = Promise.withResolvers<Response>()
  const check = vi
    .fn(async (_path: string, _init: RequestInit) => stalePage())
    .mockReturnValueOnce(pending.promise)
  // Lock can trigger a focus recheck. Delay only the stale tab's Forget request.
  await first.panel.lock()
  await new Promise(requestAnimationFrame)
  vi.stubGlobal('fetch', check)
  const forgetting = first.browser.forget()
  expect(first.signal.aborted).toBe(true)
  expect(successor.signal.aborted).toBe(false)
  pending.resolve(stalePage())
  expect(await forgetting).toBe(false)
  expect(first.browser.warning.value).toContain('Couldn’t verify this page')
  expect(first.visible()).toBe(false)
  expect(await first.browser.forget()).toBe(false)
  expect(check).toHaveBeenCalledTimes(2)
  await first.entry()
  for (const [path, init] of check.mock.calls) {
    expect(path).toBe('/api/bookmarks/session')
    expect(new Headers(init.headers).get('x-account-binding')).toBe(original)
  }
  expect((await inspectTrust(account)).revision).toBe(revision)
  expect(successor.visible()).toBe(true)
  expect(successor.cleanup).not.toHaveBeenCalled()
})

test('after a transient verification failure Forget uses the live page binding', async () => {
  account = { ...account, continuityBinding: 'original', binding: 'rotated' }
  const tab = await unlockTab()
  const live = fetch
  vi.stubGlobal('fetch', vi.fn(live).mockRejectedValueOnce(new TypeError('Offline')))
  await tab.panel.lock()
  void tab.browser.forget()
  await poll(() => expect(tab.browser.warning.value).toContain('Couldn’t verify this page'))
  expect((await inspectTrust(account)).paused).toBeFalsy()
  expect(tab.button('Pause')).toBeUndefined()
  void tab.browser.forget()
  await poll(async () => expect(await trusted()).toBe(false))
})

test.each(['linked', 'Space'])(
  'a stale %s tab locks on focus without erasing the rotated session’s unlock',
  async (mode) => {
    if (mode === 'Space') existingSpace()
    const { first, revision, original } = await rotateOpenSession()
    const live = fetch
    vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
      new Headers(init.headers).get('x-account-binding') === original
        ? Promise.resolve(stalePage())
        : live(path, init),
    )
    const successor = await autoOpen()
    window.dispatchEvent(new Event('focus'))
    await first.entry()
    expect(first.visible()).toBe(false)
    expect(first.root.textContent).toContain('sign-in')
    expect(first.signal.aborted).toBe(true)
    expect(await successor.panel.switchView(async () => {})).toBe(true)
    expect((await inspectTrust(account)).revision).toBe(revision)
    expect(successor.visible()).toBe(true)
  },
)

test.each(['bookmarks', 'zen', 'inspector'] as const)(
  'a stale %s refresh closes the view and preserves the credential',
  async (view) => {
    const tab = await unlockTab()
    const { revision } = await inspectTrust(account)
    const { prepared, signal } = tab
    const scope = view === 'inspector' ? { collection: 'notes' } : view
    const options = scopedOptions(prepared, scope, signal, tab.panel.invalidate)
    vi.stubGlobal('fetch', async () =>
      view === 'zen' ? new Response(null, { status: 403 }) : stalePage(),
    )
    await expect(options.request('/info/collections', { method: 'GET' })).rejects.toThrow(/sign-in/)
    expect(signal.aborted).toBe(true)
    await tab.entry()
    expect(tab.visible()).toBe(false)
    expect((await inspectTrust(account)).revision).toBe(revision)
    expect(await trusted()).toBe(true)
  },
)

test('a definitive reset during a data read discards only the rejected Space credential', async () => {
  existingSpace()
  const tab = await unlockTab()
  const { prepared, signal } = tab
  const options = scopedOptions(prepared, 'bookmarks', signal, tab.panel.invalidate)
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(null, {
        status: 409,
        headers: { 'X-AT-Sync-Error': 'reset_in_progress' },
      }),
  )
  await expect(options.request('/storage/crypto', { method: 'GET' })).rejects.toThrow()
  expect(signal.aborted).toBe(true)
  await poll(async () => expect(await trusted()).toBe(false))
})

test('manual recovery from a file without a link survives suspension', async () => {
  account = { did: account.did, binding: account.binding }
  const tab = mount()
  await tab.entry()
  existingSpace()
  const data = new DataTransfer()
  data.items.add(new File([value + '\n'], 'key.txt'))
  const picker = tab.root.querySelector<HTMLInputElement>('#key-file')!
  picker.files = data.files
  picker.dispatchEvent(new Event('change'))
  await poll(() => expect(tab.input()?.value).toBe(value))
  tab.continueUnlock()
  await tab.opened()
  const prepared = tab.prepared
  expect(prepared.root.keyId).toBe((await derive(value.match(/^(\d+)-(.+)$/))).kid)
  expect(JSON.stringify(prepared)).not.toContain(value.slice(14))
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 60_000)
  window.dispatchEvent(new Event('focus'))
  await nextTick()
  expect(tab.visible()).toBe(true)
  await tab.panel.lock()
  expect(tab.signal.aborted).toBe(true)
})

test.each(['pagehide', 'forget', 'switch', 'invalidate', 'silent forget'])(
  '%s cancels a late open without saving or rendering',
  async (action) => {
    const tab = mount()
    const pending = tab.deferOpen()
    await tab.submit()
    await poll(() => expect(tab.open).toHaveBeenCalledOnce())
    expect(tab.visible()).toBe(false)
    if (action === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'))
    if (action === 'forget') await forgetBrowser(account.did, account.binding)
    if (action === 'switch') tab.current.value = { ...account, binding: 'different' }
    if (action === 'invalidate') {
      tab.cleanup.mockImplementation(() => tab.panel.invalidate())
      tab.panel.invalidate('Access ended')
    }
    if (action === 'silent forget') {
      await stopTrust(account.did, true, account.binding)
      pending.resolve()
      await tab.entry()
      expect(tab.signal.aborted).toBe(true)
    } else {
      await poll(() => expect(tab.signal.aborted).toBe(true))
      pending.resolve()
      await nextTick()
      expect(tab.cleanup).toHaveBeenCalledOnce()
    }
    expect(tab.visible()).toBe(false)
    expect(await trusted()).toBe(false)
  },
)

function deferredSwitch(tab: ReturnType<typeof mount>) {
  const pending = Promise.withResolvers<void>()
  const open = vi.fn((_prepared: PreparedUnlock, _signal: AbortSignal) => pending.promise)
  const start = () => tab.panel.switchView(open)
  const started = () => poll(() => expect(open).toHaveBeenCalledOnce())
  return { pending, open, start, started }
}

test('switching reuses the owning unlock, hides the slot and preserves the saved revision', async () => {
  const tab = mount()
  await tab.entry()
  const { pending, open, start, started } = deferredSwitch(tab)
  expect(await start()).toBe(false)
  await tab.unlock()
  const { revision } = await inspectTrust(account)
  const switching = start()
  expect(await start()).toBe(false)
  await started()
  expect(tab.visible()).toBe(false)
  expect(open.mock.calls[0]![0]).toBe(tab.prepared)
  expect(open.mock.calls[0]![1]).toBe(tab.signal)
  pending.resolve()
  expect(await switching).toBe(true)
  await nextTick()
  expect(tab.visible()).toBe(true)
  expect(tab.button('Lock')).toBeUndefined()
  expect((await inspectTrust(account)).revision).toBe(revision)
  expect(tab.open).toHaveBeenCalledOnce()
  expect(tab.cleanup).not.toHaveBeenCalled()
})

test.each(['initial', 'final'])(
  'late success at the %s switch check cannot reopen a cancelled view',
  async (stage) => {
    const tab = await unlockTab()
    const response = Promise.withResolvers<Response>()
    const verify = vi.fn(fetch).mockReturnValueOnce(response.promise)
    if (stage === 'initial') vi.stubGlobal('fetch', verify)
    const open = vi.fn(async () => {
      if (stage === 'final') vi.stubGlobal('fetch', verify)
    })
    const switching = tab.panel.switchView(open)
    if (stage === 'initial') await forgetBrowser(account.did, account.binding)
    else {
      await poll(() => expect(verify).toHaveBeenCalledOnce())
      expect(tab.visible()).toBe(false)
      await tab.panel.lock()
    }
    response.resolve(new Response(null, { status: 204 }))
    expect(await switching).toBe(false)
    if (stage === 'initial') expect(open).not.toHaveBeenCalled()
    expect(tab.visible()).toBe(false)
  },
)

test('switching stays open past the old timeout', async () => {
  const tab = await unlockTab()
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 14 * 60_000)
  const panel = tab.panel
  expect(await panel.switchView(async () => {})).toBe(true)
  expect(
    await panel.switchView(async () => {
      clock.mockReturnValue(now + 16 * 60_000)
    }),
  ).toBe(true)
  expect(tab.visible()).toBe(true)
})

test.each(['before', 'after', 'callback', 'missed pause'])(
  'switch fails closed on %s failure',
  async (failure) => {
    const tab = await unlockTab()
    if (failure === 'before') authorized = false
    const open = vi.fn(async () => {
      if (failure === 'after') authorized = false
      if (failure === 'callback') throw new LibraryAccessError('Snapshot missing')
      if (failure === 'missed pause') await legacyPause(account.did)
    })
    expect(await tab.panel.switchView(open)).toBe(false)
    expect(open).toHaveBeenCalledTimes(failure === 'before' ? 0 : 1)
    expect(tab.visible()).toBe(false)
    expect(tab.signal.aborted).toBe(true)
    expect(tab.cleanup).toHaveBeenCalledOnce()
    if (failure === 'callback') expect(tab.root.textContent).toContain('Snapshot missing')
    else if (failure === 'missed pause') expect(tab.button('Continue')).toBeDefined()
    else expect(tab.root.textContent).toContain('sign-in')
  },
)

test.each(['lock', 'forget', 'pagehide', 'binding'])(
  '%s cancels a pending switch and a late failure cannot close a new unlock',
  async (action) => {
    const tab = await unlockTab()
    const { pending, start, started } = deferredSwitch(tab)
    const switching = start()
    await started()
    if (action === 'lock') await tab.panel.lock()
    if (action === 'forget') await forgetBrowser(account.did, account.binding)
    if (action === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'))
    if (action === 'binding') {
      account = { ...account, binding: 'new' }
      tab.current.value = account
    }
    await nextTick()
    expect(tab.signal.aborted).toBe(true)
    if (action === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pageshow'))
    if (action === 'lock') tab.button('Try again')!.click()
    else if (action !== 'pagehide') await tab.submit()
    await tab.opened()
    pending.reject(new Error('Late failure'))
    expect(await switching).toBe(false)
    expect(tab.visible()).toBe(true)
    expect(tab.open.mock.calls[1]![1].aborted).toBe(false)
  },
)

test('a live session closes on a failed focus check, even for trusted access', async () => {
  const tab = await unlockTab()
  authorized = false
  window.dispatchEvent(new Event('focus'))
  await tab.entry()
  expect(tab.signal.aborted).toBe(true)
  expect(tab.visible()).toBe(false)
})

test('storage unavailable: trust status rejects, temporary access still locks synchronously', async () => {
  vi.stubGlobal('indexedDB', undefined)
  vi.stubGlobal('BroadcastChannel', undefined)
  await expect(trusted()).rejects.toThrow()
  expect(await trustState()).toBe('unavailable')
  const tab = mount()
  await tab.entry()
  expect(tab.root.innerText).toContain('This browser can’t save')
  expect(tab.checkbox()).toBeNull()
  await tab.unlock()
  const closing = tab.panel.lock()
  expect(tab.signal.aborted).toBe(true)
  await expect(closing).resolves.toBe(true)
  await tab.entry()
  expect(tab.visible()).toBe(false)
})

test('a late IndexedDB open cannot commit a timed-out Forget; retry remains usable', async () => {
  const tab = await unlockTab()
  const { revision } = await inspectTrust(account)
  const open = indexedDB.open.bind(indexedDB)
  const stalled = Promise.withResolvers<IDBOpenDBRequest>()
  vi.spyOn(indexedDB, 'open').mockImplementationOnce((name, version) => {
    const request = open(name, version)
    request.addEventListener(
      'success',
      (event) => {
        event.stopImmediatePropagation()
        stalled.resolve(request)
      },
      { once: true },
    )
    return request
  })
  await tab.panel.lock()
  void tab.browser.forget()
  expect(tab.signal.aborted).toBe(true)
  const request = await stalled.promise
  await poll(() => expect(tab.browser.pending.value).toBeUndefined(), { timeout: 3500 })
  const transaction = vi.spyOn(request.result, 'transaction')
  request.dispatchEvent(new Event('success'))
  expect(transaction).not.toHaveBeenCalled()
  expect((await inspectTrust(account)).revision).toBe(revision)
  void tab.browser.forget()
  await poll(async () => expect(await trustState()).toBe('none'))
})

test('closing one view leaves the other open and preserves automatic access', async () => {
  const first = await unlockTab()
  const other = await autoOpen()
  const closing = first.panel.lock()
  expect(first.signal.aborted).toBe(true)
  expect(other.signal.aborted).toBe(false)
  await nextTick()
  expect(other.root.innerText).not.toContain('Automatic unlock paused')
  await closing
  expect(other.visible()).toBe(true)
  expect(first.button('Resume automatic unlock')).toBeUndefined()
  expect(first.button('Try again')).toBeDefined()
  expect(first.visible()).toBe(false)
  const reloaded = await autoOpen()
  void first.browser.forget()
  await poll(async () => expect(await trustState()).toBe('none'))
  expect(reloaded.visible()).toBe(false)
  expect(first.root.innerText).not.toContain('Reloading may reopen')
  const after = mount()
  await after.entry()
  expect(after.open).not.toHaveBeenCalled()
})

test('failed deletion locks immediately but keeps Forget available until a successful retry', async () => {
  const tab = await unlockTab()
  const other = await autoOpen()
  const notices: string[] = []
  observeNotices().onmessage = ({ data }) => {
    if (data.did === account.did) notices.push(data.phase ?? (data.forget ? 'forgotten' : 'paused'))
  }
  await tab.panel.lock()
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw new DOMException('Write failed', 'QuotaExceededError')
  })
  void tab.browser.forget()
  await poll(() => expect(tab.browser.error.value).toBe('forget'))
  expect(tab.button('Resume automatic unlock')).toBeUndefined()
  await poll(() => expect(notices).toEqual(['revoke', 'forget-failed']))
  expect(await trusted()).toBe(true)
  expect(other.root.textContent).not.toContain('forgotten')
  expect(other.browser.saved.value).toBe(true)
  void tab.browser.forget()
  await poll(() => expect(other.browser.saved.value).toBe(false))
  await poll(() => expect(notices).toEqual(['revoke', 'forget-failed', 'revoke', 'forgotten']))
  expect(await trusted()).toBe(false)
  expect(tab.browser.saved.value).toBe(false)
})

test.each(['channel', 'storage'])(
  'another document can lock through %s notices',
  async (method) => {
    if (method === 'storage') vi.stubGlobal('BroadcastChannel', undefined)
    const tab = await unlockTab()
    const key = libraryChannel
    const notice = { did: account.did, binding: account.binding, forget: false }
    if (method === 'storage') {
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify(notice) }))
    } else {
      const channel = new BroadcastChannel(key)
      channel.postMessage(notice)
      channel.close()
    }
    await tab.entry()
    expect(tab.signal.aborted).toBe(true)
  },
)

const registration = { id: 'YQ', salt: 'YQ' }

async function passkeyTab(
  get: (options: CredentialRequestOptions) => Promise<unknown>,
  envelope?: object,
) {
  vi.stubGlobal('PublicKeyCredential', {})
  vi.stubGlobal('navigator', { credentials: { get } })
  envelope ??= await wrap(account.did, registration, value)
  const request = fetch
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    path === '/passkey/load'
      ? Promise.resolve(Response.json({ did: account.did, entries: [{ envelope }] }))
      : request(path, init),
  )
  const tab = mount()
  await tab.entry()
  await poll(() => expect(tab.button('Continue with passkey')).toBeDefined())
  return { tab, button: tab.button('Continue with passkey')! }
}

test('cancelling the native passkey prompt aborts the request and ignores a late credential', async () => {
  const pending = Promise.withResolvers<unknown>()
  const get = vi.fn((_options: CredentialRequestOptions) => pending.promise)
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  const { tab, button } = await passkeyTab(get, { ...registration, iv: 'YQ', ciphertext: 'YQ' })
  button.click()
  await poll(() => expect(get).toHaveBeenCalledOnce())
  const signal = get.mock.calls[0]![0].signal
  expect(signal?.aborted).toBe(false)
  await page.getByRole('button', { name: 'Cancel' }).click()
  expect(signal?.aborted).toBe(true)
  const extensions = vi.fn(() => ({ prf: { results: { first: new Uint8Array(32).buffer } } }))
  pending.resolve({ id: registration.id, getClientExtensionResults: extensions })
  await tab.entry()
  expect(extensions).not.toHaveBeenCalled()
  expect(decrypt).not.toHaveBeenCalled()
  expect(tab.open).not.toHaveBeenCalled()
})

test('a PRF passkey can enroll by default', async () => {
  const { tab, button } = await passkeyTab(async () => ({
    id: registration.id,
    getClientExtensionResults: () => ({
      prf: { results: { first: new Uint8Array(32).fill(9).buffer } },
    }),
  }))
  expect(tab.root.querySelectorAll('button.primary')).toHaveLength(1)
  expect(tab.root.querySelector('button.primary')).toBe(button)
  expect(tab.root.innerText).not.toContain('Or choose your saved .txt file')
  const alternative = [...tab.root.querySelectorAll('summary')].find((item) =>
    item.textContent?.includes('recovery key instead'),
  )
  alternative!.click()
  expect(tab.root.innerText).toContain('Or choose your saved .txt file')
  button.click()
  await tab.opened()
  expect(tab.prepared.root.keyId).toBe(account.keyId)
  expect(await trusted()).toBe(true)
})
