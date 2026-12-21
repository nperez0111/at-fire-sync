import { provideBrowserTrust } from '../../composables/useBrowserTrust'
import type { LibraryPreview } from '../../../src/client/library/unlock'
import { beforeEach, expect, test, vi } from 'vitest'
import { poll } from '../../../test/support/poll'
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
let account: LibraryAccount
let authorized: boolean
const hosts = new Set<() => void>()

beforeEach(async () => {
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
  const entry = async () => {
    await nextTick()
    await poll(() => expect(input()?.readOnly ?? button('Try again')?.disabled).toBe(false))
  }
  async function submit(raw = value) {
    await entry()
    input()!.value = raw
    root.querySelector<HTMLButtonElement>('#unlock')!.click()
  }
  return {
    root,
    get browser() {
      return browser
    },
    current,
    panel,
    open,
    cleanup,
    dispose,
    input,
    checkbox,
    button,
    visible,
    entry,
    submit,
  }
}

async function isTrusted(did: string, binding: string, keyId?: string, trustBinding?: string) {
  return !!(await inspectTrust({ did, binding, keyId, trustBinding })).saved
}
const trusted = () => isTrusted(account.did, account.binding, account.keyId, account.trustBinding)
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
    const pending = Promise.withResolvers<void>()
    const tab = mount({ title, collection })
    tab.open.mockReturnValueOnce(pending.promise)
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
      await poll(() => expect(tab.visible()).toBe(true))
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
  const pending = Promise.withResolvers<void>()
  tab.open.mockReturnValueOnce(pending.promise)
  input.value = value
  tab.root.querySelector<HTMLButtonElement>('#unlock')!.click()
  await nextTick()
  expect(tab.root.querySelector('[role=status]')).toHaveTextContent('Unlocking…')
  expect(tab.root.querySelector('svg[aria-hidden="true"]')).toBeVisible()
  expect(tab.button('Cancel')).toBeVisible()
  expect(tab.input()).toBe(input)
  expect(input.value).toBe('')
  expect(input.getClientRects()).toHaveLength(0)
  await poll(() => expect(tab.open).toHaveBeenCalledOnce())
  pending.resolve()
  await poll(() => expect(tab.visible()).toBe(true))
})

test('shows only the destination, leaving account identity to the profile', async () => {
  const tab = mount({
    title: 'Collection inspector',
    collection: 'history',
  })
  await tab.entry()
  expect(tab.root.textContent).not.toContain('Account DID')
  expect(tab.root.textContent).not.toContain(account.did)
  expect(tab.root.innerText).toContain('Inspect records in your history collection.')
  expect(tab.button('Continue')).toBeDefined()
  tab.dispose()
  const zen = mount({ title: 'Zen Spaces' })
  await zen.entry()
  expect(zen.root.textContent).not.toContain(account.did)
  expect(zen.root.innerText).toContain('Browse your synced Zen spaces and live tabs.')
  zen.dispose()
  const bookmarks = mount()
  await bookmarks.entry()
  expect(bookmarks.root.textContent).not.toContain(account.did)
  expect(bookmarks.root.innerText).toContain('Browse and edit your synced Firefox bookmarks.')
})

test('the decorative illustration shares the heading row and yields space on short screens', async () => {
  const { innerWidth, innerHeight } = window
  const tab = mount()
  try {
    await page.viewport(1024, 800)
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
  } finally {
    await page.viewport(innerWidth, innerHeight)
  }
})

test('explains saved access without a preference and requires a credential after a legacy pause', async () => {
  const tab = mount()
  await tab.entry()
  expect(tab.checkbox()).toBeNull()
  expect(tab.root.innerText).toContain('Anyone using')
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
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

test('confirmation locks the revoked session in other tabs and forgets its key before submission', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const channel = new BroadcastChannel('at-fire-sync:library')
  const notices: boolean[] = []
  channel.onmessage = ({ data }) => {
    if (data.did === account.did && data.binding === account.binding) notices.push(data.forget)
  }
  try {
    confirm(account.binding)
    expect(tab.open.mock.calls[0]?.[1].aborted).toBe(true)
    await poll(() => expect(notices).toEqual([false, true]))
    expect(tab.visible()).toBe(false)
    expect(await trusted()).toBe(false)
  } finally {
    channel.close()
  }
})

test('missing and stale confirmation bindings preserve a newer session and its automatic unlock', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  confirm()
  confirm('')
  confirm('older-session')
  expect(tab.open.mock.calls[0]?.[1].aborted).toBe(false)
  const next = mount()
  await poll(() => expect(next.visible()).toBe(true))
  expect(tab.visible()).toBe(true)
  expect(await trusted()).toBe(true)
})

test('inaccessible storage cannot block the confirmation form or local lock', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  vi.stubGlobal('indexedDB', undefined)
  const root = confirm(account.binding)
  await tab.entry()
  expect(tab.visible()).toBe(false)
  expect(root.querySelector<HTMLInputElement>('#confirm')?.disabled).toBe(false)
  expect(root.querySelector<HTMLButtonElement>('button')?.disabled).toBe(false)
})

test('only a successful load with a matching key can enroll; restart, lock, resume and forget span tabs', async () => {
  const first = mount()
  await first.submit(value.replace('-A', '-B'))
  await first.entry()
  expect(first.open).not.toHaveBeenCalled()
  expect(await trusted()).toBe(false)
  first.open.mockRejectedValueOnce(new LibraryAccessError('Snapshot missing'))
  await first.submit()
  await first.entry()
  expect(first.root.textContent).toContain('Snapshot missing')
  expect(first.visible()).toBe(false)
  expect(await trusted()).toBe(false)
  await first.submit()
  await poll(() => expect(first.visible()).toBe(true))
  const { saved } = await inspectTrust(account)
  expect(saved?.key.extractable).toBe(false)
  await expect(unseal({ ...account, trustBinding: 'changed' }, saved!)).rejects.toThrow()
  expect(new TextDecoder().decode(saved?.ciphertext)).not.toContain(value)
  expect(JSON.stringify(localStorage)).not.toContain(value)
  first.dispose()
  const second = mount()
  await poll(() => expect(second.visible()).toBe(true))
  expect(second.button('Pause')).toBeUndefined()
  expect(second.open.mock.calls[0]?.[0].root.keyId).toBe(account.keyId)
  await forgetBrowser(account.did, 'stale-session')
  expect(second.visible()).toBe(true)
  expect((await inspectTrust(account)).paused).toBeFalsy()
  await previouslyPaused()
  await second.entry()
  expect(second.open.mock.calls[0]?.[1].aborted).toBe(true)
  expect(await trusted()).toBe(true)
  const third = mount()
  await third.entry()
  expect(third.open).not.toHaveBeenCalled()
  await third.submit()
  await poll(() => expect(third.visible()).toBe(true))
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
  await tab.submit()
  await tab.entry()
  expect(await trusted()).toBe(false)
  expect(tab.visible()).toBe(false)
  authorized = true
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  expect(await isTrusted(account.did, 'other', account.keyId, account.trustBinding)).toBe(false)
  expect(await isTrusted(account.did, account.binding, account.keyId, 'new-link')).toBe(false)
  expect(await isTrusted(account.did, account.binding, account.keyId)).toBe(false)
  expect(await isTrusted(account.did, account.binding, 'new-key', account.trustBinding)).toBe(false)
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
function existingSpace() {
  const keyId = account.keyId!
  account = { did: account.did, binding: account.binding }
  const check = vi.fn(async (_path: string, _init: RequestInit) =>
    Response.json({ trustBinding: opaque }),
  )
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    path === '/api/bookmarks/session'
      ? Promise.resolve(new Response(null, { status: 204 }))
      : check(path, init),
  )
  return { check, keyId }
}

test('existing Space enrollment requires a successful open and a live binding', async () => {
  const { check, keyId } = existingSpace()
  const tab = mount()
  await tab.entry()
  tab.open.mockRejectedValueOnce(new LibraryAccessError('Key mismatch'))
  await tab.submit()
  await tab.entry()
  expect(check).not.toHaveBeenCalled()
  expect(await trusted()).toBe(false)
  const pending = Promise.withResolvers<Response>()
  check.mockReturnValueOnce(pending.promise)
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
  pending.resolve(Response.json({ trustBinding: opaque }))
  await poll(() => expect(tab.visible()).toBe(true))
  const { saved } = await inspectTrust(account)
  expect(saved?.key.extractable).toBe(false)
  expect(JSON.stringify(saved)).not.toContain(value.slice(14))
  expect(JSON.stringify(saved)).not.toContain(tab.open.mock.calls[1]![0].proof)
  expect(await isTrusted(account.did, 'other')).toBe(false)
  expect(await isTrusted(account.did, account.binding, keyId, opaque)).toBe(false)
  await expect(
    unseal(account, { ...saved!, space: { keyId, trustBinding: 'c'.repeat(43) } }),
  ).rejects.toThrow()
  await expect(unseal({ ...account, binding: 'different' }, saved!)).rejects.toThrow()
  tab.dispose()
  check.mockClear()
  const restored = mount()
  await poll(() => expect(restored.visible()).toBe(true))
  expect(await restored.panel.value!.switchView(async () => {})).toBe(true)
  expect(check).toHaveBeenCalledTimes(4)
  await previouslyPaused()
  expect(await trustState()).toBe('paused')
  await restored.submit()
  await poll(() => expect(restored.visible()).toBe(true))
  for (const [path, init] of check.mock.calls.slice(0, 4)) {
    expect(path).toBe('/api/bookmarks/space-trust')
    expect(JSON.parse(String(init.body))).toEqual({ keyId, trustBinding: opaque })
  }
  expect(JSON.parse(String(check.mock.calls.at(-1)![1].body))).toEqual({ keyId })
  await forgetBrowser(account.did, account.binding)
  expect(await trusted()).toBe(false)
  expect(restored.visible()).toBe(false)
})

test.each([403, 409, 503, 200])(
  'Space verification status %s gates decryption and retry',
  async (status) => {
    const { check } = existingSpace()
    const first = mount()
    await first.submit()
    await poll(() => expect(first.visible()).toBe(true))
    first.dispose()
    const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
    check.mockResolvedValueOnce(Response.json({ trustBinding: 'c'.repeat(43) }, { status }))
    const tab = mount()
    await tab.entry()
    expect(tab.visible()).toBe(false)
    expect(tab.open).not.toHaveBeenCalled()
    expect(decrypt).not.toHaveBeenCalled()
    if (status === 503) {
      expect(await trusted()).toBe(true)
      tab.button('Try again')!.click()
      await poll(() => expect(tab.visible()).toBe(true))
    } else {
      await poll(async () => expect(await trusted()).toBe(false))
      expect(tab.root.textContent).toContain('sign-in')
    }
  },
)

test('Space resume verifies before decrypt and rejects a different recovered key ID', async () => {
  const { check, keyId } = existingSpace()
  const wrong = value.replace('-A', '-B')
  await trust(account, wrong, undefined, new AbortController().signal, {
    keyId,
    trustBinding: opaque,
  })
  const tab = mount()
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  check.mockResolvedValueOnce(new Response(null, { status: 503 }))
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
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const cache = tab.open.mock.calls[0]![0].cache!
  expect(await cache.read('spaces')).toEqual(spaces)
  expect(await cache.read('bookmarks')).toBeUndefined()
  await cache.write('bookmarks', bookmarks)
  expect(await cache.read('bookmarks')).toEqual(bookmarks)
  await cache.invalidate!('spaces')
  tab.dispose()
  const restored = mount()
  await poll(() => expect(restored.visible()).toBe(true))
  const live = restored.open.mock.calls[0]![0].cache!
  expect(await live.read('spaces')).toBeUndefined()
  expect(await live.read('bookmarks')).toEqual(bookmarks)
})

test('only committed Space trust enables snapshots, including after same-DID reauthentication', async () => {
  const { check } = existingSpace()
  const tab = mount()
  const snapshot = snapshotFor('bookmarks')
  const stored = Promise.withResolvers<void>()
  tab.open.mockImplementationOnce(async ({ cache }) => {
    await cache!.write('bookmarks', snapshot)
    stored.resolve()
  })
  const pending = Promise.withResolvers<Response>()
  check.mockReturnValueOnce(pending.promise)
  await tab.submit()
  await stored.promise
  const cache = tab.open.mock.calls[0]![0].cache!
  expect(await cache.read('bookmarks')).toBeUndefined()
  expect(await trusted()).toBe(false)
  pending.resolve(Response.json({ trustBinding: opaque }))
  await poll(() => expect(tab.visible()).toBe(true))
  await poll(async () => expect(await cache.read('bookmarks')).toEqual(snapshot))
  tab.dispose()
  const continuityBinding = account.binding
  account = { ...account, continuityBinding, binding: 'rotated' }
  check.mockClear()
  let restored: unknown
  const again = mount({
    async preview({ cache }) {
      restored = await cache.read('bookmarks')
      return !!restored
    },
  })
  await poll(() => expect(again.visible()).toBe(true))
  expect(restored).toEqual(snapshot)
  for (const [, init] of check.mock.calls)
    expect(new Headers(init.headers).get('x-account-binding')).toBe('rotated')
  const [prepared] = again.open.mock.calls[0]!
  expect(prepared.binding).toBe('rotated')
  expect(await prepared.cache?.read('bookmarks')).toEqual(snapshot)
  await previouslyPaused()
  expect((await inspectTrust(account)).paused).toBe(true)
  expect(await prepared.cache?.read('bookmarks')).toBeUndefined()
  confirm(continuityBinding)
  await poll(async () => expect((await inspectTrust(account)).saved).toBeUndefined())
})

test('linked trust survives a page binding rotation without using the previous session for live checks', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  tab.dispose()
  account = { ...account, continuityBinding: account.binding, binding: 'rotated' }
  const restored = mount()
  await poll(() => expect(restored.visible()).toBe(true))
  expect(restored.open.mock.calls[0]![0].binding).toBe('rotated')
  await restored.panel.value!.lock()
  void restored.browser.forget()
  await poll(async () => expect((await inspectTrust(account)).saved).toBeUndefined())
})

test('a failed enrollment drops staged snapshots and allows a manual retry', async () => {
  const { check } = existingSpace()
  check.mockResolvedValueOnce(new Response(null, { status: 503 }))
  const tab = mount()
  tab.open.mockImplementationOnce(async ({ cache }) => {
    await cache!.write('spaces', { records: ['first attempt'] })
  })
  await tab.submit()
  await tab.entry()
  expect(tab.visible()).toBe(false)
  expect(await trusted()).toBe(false)
  const [first, signal] = tab.open.mock.calls[0]!
  expect(signal.aborted).toBe(true)
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  await first.cache!.write('spaces', { records: ['late attempt'] })
  expect(await tab.open.mock.calls[1]![0].cache!.read('spaces')).toBeUndefined()
})

async function previewFixture() {
  const { keyId } = existingSpace()
  const space = { keyId, trustBinding: opaque }
  await trust(account, value, undefined, new AbortController().signal, space)
  account = { ...account, continuityBinding: account.binding, binding: 'live' }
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
  const shown = () => poll(() => expect(tab.root.innerText).toContain('Cached view'))
  return { tab, preview, gate, remote, final, full, allow, shown }
}

test('only the gated preview mounts before Space verification and stays mounted through final verification', async () => {
  const { tab, preview, allow, remote, final, full, shown } = await previewFixture()
  expect(preview).not.toHaveBeenCalled()
  allow()
  await shown()
  expect(tab.root.querySelector('[role=status], svg, input')).toBeNull()
  const node = tab.root.querySelector('p')
  const [input, signal] = preview.mock.calls[0]!
  expect(Object.keys(input).sort()).toEqual(['cache', 'root'])
  expect(Object.keys(input.cache)).toEqual(['read'])
  expect(tab.open).not.toHaveBeenCalled()
  expect(tab.visible()).toBe(false)
  remote.resolve(Response.json({ trustBinding: opaque }))
  await poll(() => expect(full).toHaveBeenCalledTimes(2))
  const [live, owner] = tab.open.mock.calls[0]!
  expect(owner).toBe(signal)
  expect(live.cache).toBe(input.cache)
  expect(live.root.keyId === input.root.keyId).toBe(true)
  expect(tab.root.innerText).toContain('Cached view')
  final.resolve(Response.json({ trustBinding: opaque }))
  await poll(() => expect(tab.visible()).toBe(true))
  expect(tab.root.querySelector('p')).toBe(node)
  expect(signal.aborted).toBe(false)
})

test('a stale preview gate never unseals a key even if full verification wins', async () => {
  const { tab, preview, gate, remote } = await previewFixture()
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  remote.resolve(Response.json({ trustBinding: opaque }))
  gate.resolve(stalePage())
  await tab.entry()
  expect(decrypt).not.toHaveBeenCalled()
  expect(preview).not.toHaveBeenCalled()
  expect(tab.open).not.toHaveBeenCalled()
  expect((await inspectTrust(account)).saved).toBeDefined()
})

test('a completed cache miss keeps the same reader for live opening without mounting a preview', async () => {
  const { tab, preview, allow, remote, final, full } = await previewFixture()
  preview.mockResolvedValueOnce(false)
  allow()
  remote.resolve(Response.json({ trustBinding: opaque }))
  await poll(() => expect(full).toHaveBeenCalledTimes(2))
  const [input, lifetime] = preview.mock.calls[0]!
  const [live, owner] = tab.open.mock.calls[0]!
  expect(live.cache).toBe(input.cache)
  expect(owner).toBe(lifetime)
  expect(tab.root.innerText).not.toContain('Cached view')
  expect(tab.visible()).toBe(false)
  final.resolve(Response.json({ trustBinding: opaque }))
  await poll(() => expect(tab.visible()).toBe(true))
})

test('a stalled optional preview releases a healthy live open and cannot render late', async () => {
  const { tab, preview, allow, remote, final } = await previewFixture()
  const late = Promise.withResolvers<boolean>()
  preview.mockReturnValueOnce(late.promise)
  allow()
  remote.resolve(Response.json({ trustBinding: opaque }))
  final.resolve(Response.json({ trustBinding: opaque }))
  await poll(() => expect(preview).toHaveBeenCalledOnce())
  const [input, lifetime, child] = preview.mock.calls[0]!
  expect(Object.keys(input.cache)).toEqual(['read'])
  await poll(() => expect(tab.visible()).toBe(true), { timeout: 5000 })
  const [live, owner] = tab.open.mock.calls[0]!
  expect(child.aborted).toBe(true)
  expect(owner.aborted).toBe(false)
  expect(owner).toBe(lifetime)
  expect(live.cache).toBe(input.cache)
  late.resolve(true)
  await new Promise(requestAnimationFrame)
  expect(tab.root.innerText).not.toContain('Cached view')
  expect(tab.visible()).toBe(true)
  expect(tab.cleanup).not.toHaveBeenCalled()
})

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
    await poll(() => expect(tab.visible()).toBe(true), { timeout: 5000 })
    expect(liveKeys).toHaveBeenCalledOnce()
  } finally {
    stalled.resolve(undefined)
    session.dispose()
  }
})

test('an expired displayed preview hides without cancelling ongoing live verification', async () => {
  const { tab, allow, remote, final, shown } = await previewFixture()
  allow()
  await shown()
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
  window.dispatchEvent(new Event('focus'))
  await nextTick()
  expect(tab.root.innerText).not.toContain('Cached view')
  remote.resolve(Response.json({ trustBinding: opaque }))
  final.resolve(Response.json({ trustBinding: opaque }))
  await poll(() => expect(tab.visible()).toBe(true))
  expect(tab.cleanup).not.toHaveBeenCalled()
})

test.each(['remote', 'final', 'pagehide', 'switch', 'forget'] as const)(
  'preview is revoked by %s and a late success cannot reveal private data',
  async (failure) => {
    const { tab, preview, allow, remote, final, full, shown } = await previewFixture()
    allow()
    await shown()
    const signal = preview.mock.calls[0]![1]
    if (failure === 'remote') remote.resolve(new Response(null, { status: 503 }))
    if (failure === 'final') {
      remote.resolve(Response.json({ trustBinding: opaque }))
      await poll(() => expect(full).toHaveBeenCalledTimes(2))
      final.resolve(new Response(null, { status: 503 }))
    }
    if (failure === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'))
    if (failure === 'switch') expect(await tab.panel.value!.switchView(async () => {})).toBe(false)
    if (failure === 'forget') await forgetBrowser(account.did, account.continuityBinding)
    await poll(() => expect(signal.aborted).toBe(true))
    remote.resolve(Response.json({ trustBinding: opaque }))
    final.resolve(Response.json({ trustBinding: opaque }))
    await nextTick()
    expect(tab.root.innerText).not.toContain('Cached view')
    expect(tab.visible()).toBe(false)
    expect(tab.open).toHaveBeenCalledTimes(failure === 'final' ? 1 : 0)
    expect(!!(await inspectTrust(account)).saved).toBe(failure !== 'forget')
  },
)

test('a revision lost while decoding a preview never opens the slot', async () => {
  const { tab, preview, allow } = await previewFixture()
  const result = Promise.withResolvers<boolean>()
  preview.mockReturnValueOnce(result.promise)
  allow()
  await poll(() => expect(preview).toHaveBeenCalledOnce())
  await legacyPause(account.did)
  result.resolve(true)
  await tab.entry()
  expect(tab.open).not.toHaveBeenCalled()
  expect(tab.root.innerText).not.toContain('Cached view')
  expect(preview.mock.calls[0]![1].aborted).toBe(true)
})

test('a late preview cannot replace the verified retry after an earlier Space failure', async () => {
  const { tab, preview, allow, remote, final } = await previewFixture()
  const late = Promise.withResolvers<boolean>()
  preview.mockReturnValueOnce(late.promise).mockResolvedValueOnce(false)
  allow()
  await poll(() => expect(preview).toHaveBeenCalledOnce())
  remote.resolve(new Response(null, { status: 503 }))
  await tab.entry()
  expect(preview.mock.calls[0]![1].aborted).toBe(true)
  final.resolve(Response.json({ trustBinding: opaque }))
  tab.button('Try again')!.click()
  await poll(() => expect(tab.visible()).toBe(true))
  late.resolve(true)
  await new Promise(requestAnimationFrame)
  expect(tab.root.innerText).not.toContain('Cached view')
  expect(tab.visible()).toBe(true)
  expect(tab.open).toHaveBeenCalledOnce()
})

test('linked previews require the link binding; cache failure still permits a live open', async () => {
  await trust(account, value, undefined, new AbortController().signal)
  const request = vi.fn(fetch)
  vi.stubGlobal('fetch', request)
  const preview = vi.fn<LibraryPreview>(async () => {
    throw Error('Bad cache')
  })
  const tab = mount({ preview })
  await poll(() => expect(tab.visible()).toBe(true))
  const headers = request.mock.calls
    .map(([, init]) => new Headers(init?.headers))
    .find((h) => h.get('x-library-preview') === '1')
  expect(headers?.get('x-trust-binding')).toBe(account.trustBinding)
  expect(preview).toHaveBeenCalledOnce()
  expect(tab.open).toHaveBeenCalledOnce()
})

test('inspector, temporary access and legacy Resume skip previews', async () => {
  const preview = vi.fn<LibraryPreview>(async () => true)
  const tab = mount({ preview })
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  tab.dispose()
  const inspector = mount({ preview, collection: 'history' })
  await poll(() => expect(inspector.visible()).toBe(true))
  inspector.dispose()
  await legacyPause(account.did)
  const paused = mount({ preview })
  await paused.entry()
  await paused.submit()
  await poll(() => expect(paused.visible()).toBe(true))
  expect(preview).not.toHaveBeenCalled()
})

test('a failed final Space check hides the auto-opened data and preserves the revision for retry', async () => {
  const { check } = existingSpace()
  const first = mount()
  await first.submit()
  await poll(() => expect(first.visible()).toBe(true))
  first.dispose()
  const { revision } = await inspectTrust(account)
  check
    .mockResolvedValueOnce(Response.json({ trustBinding: opaque }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  const tab = mount()
  await tab.entry()
  expect(tab.open).toHaveBeenCalledOnce()
  expect(tab.open.mock.calls[0]![1].aborted).toBe(true)
  expect(tab.visible()).toBe(false)
  tab.button('Try again')!.click()
  await poll(() => expect(tab.visible()).toBe(true))
  expect((await inspectTrust(account)).revision).toBe(revision)
})

test('confirmed revocation immediately withdraws a sibling preview before storage cleanup', async () => {
  const { tab, preview, allow, remote, shown, full } = await previewFixture()
  allow()
  await shown()
  full
    .mockResolvedValueOnce(Response.json({ trustBinding: opaque }))
    .mockResolvedValueOnce(Response.json({ trustBinding: opaque }))
  const sibling = mount()
  await poll(() => expect(sibling.visible()).toBe(true))
  const [prepared] = sibling.open.mock.calls[0]!
  const signal = preview.mock.calls[0]![1]
  prepared.onRevoked!()
  expect(signal.aborted).toBe(true)
  expect(tab.cleanup).toHaveBeenCalledOnce()
  remote.resolve(Response.json({ trustBinding: opaque }))
  await nextTick()
  expect(tab.root.innerText).not.toContain('Cached view')
  expect(tab.button('Try again')).toBeUndefined()
  await poll(async () => expect((await inspectTrust(account)).saved).toBeUndefined())
  expect(tab.open).not.toHaveBeenCalled()
  expect(tab.button('Try again')).toBeUndefined()
})

test('a late Space denial cannot delete or lock a replacement credential', async () => {
  const { check, keyId } = existingSpace()
  const first = mount()
  await first.submit()
  await poll(() => expect(first.visible()).toBe(true))
  const pending = Promise.withResolvers<Response>()
  check.mockReturnValueOnce(pending.promise)
  const switching = first.panel.value!.switchView(async () => {})
  const { revision } = await inspectTrust(account)
  const replacement = await trust(account, value, revision, new AbortController().signal, {
    keyId,
    trustBinding: 'c'.repeat(43),
  })
  check.mockImplementation(async () => Response.json({ trustBinding: 'c'.repeat(43) }))
  const successor = mount()
  await poll(() => expect(successor.visible()).toBe(true))
  pending.resolve(new Response(null, { status: 409 }))
  expect(await switching).toBe(false)
  expect((await inspectTrust(account)).revision).toBe(replacement)
  expect(await trusted()).toBe(true)
  expect(successor.visible()).toBe(true)
  expect(successor.cleanup).not.toHaveBeenCalled()
  expect(successor.open.mock.calls[0]![1].aborted).toBe(false)
})

function stalePage() {
  return new Response(null, { status: 403, headers: { 'X-AT-Sync-Error': 'stale_session' } })
}

test('a stale tab closes locally but cannot forget its reauthenticated successor', async () => {
  const first = mount()
  await first.submit()
  await poll(() => expect(first.visible()).toBe(true))
  const { revision } = await inspectTrust(account)
  const original = account.binding
  account = { ...account, continuityBinding: original, binding: 'rotated' }
  const successor = mount()
  await poll(() => expect(successor.visible()).toBe(true))
  const pending = Promise.withResolvers<Response>()
  const check = vi
    .fn(async (_path: string, _init: RequestInit) => stalePage())
    .mockReturnValueOnce(pending.promise)
  // Lock can trigger a focus recheck. Delay only the stale tab's Forget request.
  await first.panel.value!.lock()
  vi.stubGlobal('fetch', check)
  void first.browser.forget()
  expect(first.open.mock.calls[0]![1].aborted).toBe(true)
  expect(successor.open.mock.calls[0]![1].aborted).toBe(false)
  pending.resolve(stalePage())
  await poll(() => expect(first.browser.warning.value).toContain('Couldn’t verify this page'))
  expect(first.visible()).toBe(false)
  void first.browser.forget()
  await poll(() => expect(check).toHaveBeenCalledTimes(2))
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
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const live = fetch
  vi.stubGlobal('fetch', vi.fn(live).mockRejectedValueOnce(new TypeError('Offline')))
  await tab.panel.value!.lock()
  void tab.browser.forget()
  await poll(() => expect(tab.browser.warning.value).toContain('Couldn’t verify this page'))
  expect((await inspectTrust(account)).paused).toBeFalsy()
  expect(tab.button('Pause')).toBeUndefined()
  void tab.browser.forget()
  await poll(async () => expect(await trusted()).toBe(false))
})

test('a stale Space auto-open cannot decrypt or delete the saved unlock', async () => {
  const { check } = existingSpace()
  const first = mount()
  await first.submit()
  await poll(() => expect(first.visible()).toBe(true))
  first.dispose()
  const { revision } = await inspectTrust(account)
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  check.mockResolvedValueOnce(stalePage())
  const stale = mount()
  await stale.entry()
  expect(stale.root.textContent).toContain('sign-in')
  expect(decrypt).not.toHaveBeenCalled()
  expect(stale.open).not.toHaveBeenCalled()
  expect((await inspectTrust(account)).revision).toBe(revision)
})

test.each(['linked', 'Space'])(
  'a stale %s tab locks on focus without erasing the rotated session’s unlock',
  async (mode) => {
    if (mode === 'Space') existingSpace()
    const first = mount()
    await first.submit()
    await poll(() => expect(first.visible()).toBe(true))
    const { revision } = await inspectTrust(account)
    const original = account.binding
    account = { ...account, continuityBinding: original, binding: 'rotated' }
    const live = fetch
    vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
      new Headers(init.headers).get('x-account-binding') === original
        ? Promise.resolve(stalePage())
        : live(path, init),
    )
    const successor = mount()
    await poll(() => expect(successor.visible()).toBe(true))
    window.dispatchEvent(new Event('focus'))
    await first.entry()
    expect(first.visible()).toBe(false)
    expect(first.root.textContent).toContain('sign-in')
    expect(first.open.mock.calls[0]![1].aborted).toBe(true)
    expect(await successor.panel.value!.switchView(async () => {})).toBe(true)
    expect((await inspectTrust(account)).revision).toBe(revision)
    expect(successor.visible()).toBe(true)
  },
)

test.each(['bookmarks', 'zen', 'inspector'] as const)(
  'a stale %s refresh closes the view and preserves the credential',
  async (view) => {
    const tab = mount()
    await tab.submit()
    await poll(() => expect(tab.visible()).toBe(true))
    const { revision } = await inspectTrust(account)
    const [prepared, signal] = tab.open.mock.calls[0]!
    const scope = view === 'inspector' ? { collection: 'notes' } : view
    const options = scopedOptions(prepared, scope, signal, tab.panel.value!.invalidate)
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
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const [prepared, signal] = tab.open.mock.calls[0]!
  const options = scopedOptions(prepared, 'bookmarks', signal, tab.panel.value!.invalidate)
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
  tab.root.querySelector<HTMLButtonElement>('#unlock')!.click()
  await poll(() => expect(tab.visible()).toBe(true))
  const prepared = tab.open.mock.calls[0]![0]
  expect(prepared.root.keyId).toBe((await derive(value.match(/^(\d+)-(.+)$/))).kid)
  expect(JSON.stringify(prepared)).not.toContain(value.slice(14))
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 60_000)
  window.dispatchEvent(new Event('focus'))
  await nextTick()
  expect(tab.visible()).toBe(true)
  await tab.panel.value!.lock()
  expect(tab.open.mock.calls[0]?.[1].aborted).toBe(true)
})

test.each(['pagehide', 'forget', 'switch', 'invalidate'])(
  '%s cancels a late open without saving or rendering',
  async (action) => {
    const pending = Promise.withResolvers<void>()
    const tab = mount()
    tab.open.mockReturnValueOnce(pending.promise)
    await tab.submit()
    await poll(() => expect(tab.open).toHaveBeenCalledOnce())
    expect(tab.visible()).toBe(false)
    const signal = tab.open.mock.calls[0]![1]
    if (action === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'))
    if (action === 'forget') await forgetBrowser(account.did, account.binding)
    if (action === 'switch') tab.current.value = { ...account, binding: 'different' }
    if (action === 'invalidate') {
      tab.cleanup.mockImplementation(() => tab.panel.value?.invalidate())
      tab.panel.value?.invalidate('Access ended')
    }
    await poll(() => expect(signal.aborted).toBe(true))
    pending.resolve()
    await nextTick()
    expect(tab.visible()).toBe(false)
    expect(await trusted()).toBe(false)
    expect(tab.cleanup).toHaveBeenCalledOnce()
  },
)

test('switching reuses the owning unlock, hides the slot and preserves the saved revision', async () => {
  const tab = mount()
  await tab.entry()
  const panel = tab.panel.value!
  const pending = Promise.withResolvers<void>()
  const open = vi.fn((_prepared: PreparedUnlock, _signal: AbortSignal) => pending.promise)
  expect(await panel.switchView(open)).toBe(false)
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const { revision } = await inspectTrust(account)
  const switching = panel.switchView(open)
  expect(await panel.switchView(open)).toBe(false)
  await poll(() => expect(open).toHaveBeenCalledOnce())
  expect(tab.visible()).toBe(false)
  expect(open.mock.calls[0]![0]).toBe(tab.open.mock.calls[0]![0])
  expect(open.mock.calls[0]![1]).toBe(tab.open.mock.calls[0]![1])
  pending.resolve()
  expect(await switching).toBe(true)
  await nextTick()
  expect(tab.visible()).toBe(true)
  expect(tab.button('Lock')).toBeUndefined()
  expect((await inspectTrust(account)).revision).toBe(revision)
  expect(tab.open).toHaveBeenCalledOnce()
  expect(tab.cleanup).not.toHaveBeenCalled()
})

test('revocation during the first switch check prevents access to the prepared unlock', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const response = Promise.withResolvers<Response>()
  vi.stubGlobal('fetch', () => response.promise)
  const open = vi.fn(async () => {})
  const switching = tab.panel.value!.switchView(open)
  await forgetBrowser(account.did, account.binding)
  response.resolve(new Response(null, { status: 204 }))
  expect(await switching).toBe(false)
  expect(open).not.toHaveBeenCalled()
  expect(tab.visible()).toBe(false)
})

test('the switched view stays hidden until final verification and a late success cannot reopen it', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const response = Promise.withResolvers<Response>()
  const verify = vi
    .fn(async () => new Response(null, { status: 204 }))
    .mockReturnValueOnce(response.promise)
  const switching = tab.panel.value!.switchView(async () => {
    vi.stubGlobal('fetch', verify)
  })
  await poll(() => expect(verify).toHaveBeenCalledOnce())
  expect(tab.visible()).toBe(false)
  await tab.panel.value!.lock()
  response.resolve(new Response(null, { status: 204 }))
  expect(await switching).toBe(false)
  expect(tab.visible()).toBe(false)
})

test('switching stays open past the old timeout', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 14 * 60_000)
  const panel = tab.panel.value!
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
    const tab = mount()
    await tab.submit()
    await poll(() => expect(tab.visible()).toBe(true))
    if (failure === 'before') authorized = false
    const open = vi.fn(async () => {
      if (failure === 'after') authorized = false
      if (failure === 'callback') throw new LibraryAccessError('Snapshot missing')
      if (failure === 'missed pause') await legacyPause(account.did)
    })
    expect(await tab.panel.value!.switchView(open)).toBe(false)
    expect(open).toHaveBeenCalledTimes(failure === 'before' ? 0 : 1)
    expect(tab.visible()).toBe(false)
    expect(tab.open.mock.calls[0]![1].aborted).toBe(true)
    expect(tab.cleanup).toHaveBeenCalledOnce()
    if (failure === 'callback') expect(tab.root.textContent).toContain('Snapshot missing')
    else if (failure === 'missed pause') expect(tab.button('Continue')).toBeDefined()
    else expect(tab.root.textContent).toContain('sign-in')
  },
)

test.each(['lock', 'forget', 'pagehide', 'binding'])(
  '%s cancels a pending switch and a late failure cannot close a new unlock',
  async (action) => {
    const tab = mount()
    await tab.submit()
    await poll(() => expect(tab.visible()).toBe(true))
    const pending = Promise.withResolvers<void>()
    const open = vi.fn(() => pending.promise)
    const switching = tab.panel.value!.switchView(open)
    await poll(() => expect(open).toHaveBeenCalledOnce())
    if (action === 'lock') await tab.panel.value!.lock()
    if (action === 'forget') await forgetBrowser(account.did, account.binding)
    if (action === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'))
    if (action === 'binding') {
      account = { ...account, binding: 'new' }
      tab.current.value = account
    }
    await nextTick()
    expect(tab.open.mock.calls[0]![1].aborted).toBe(true)
    if (action === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pageshow'))
    if (action === 'lock') tab.button('Try again')!.click()
    else if (action !== 'pagehide') await tab.submit()
    await poll(() => expect(tab.visible()).toBe(true))
    pending.reject(new Error('Late failure'))
    expect(await switching).toBe(false)
    expect(tab.visible()).toBe(true)
    expect(tab.open.mock.calls[1]![1].aborted).toBe(false)
  },
)

test('a live session closes on a failed focus check, even for trusted access', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  authorized = false
  window.dispatchEvent(new Event('focus'))
  await tab.entry()
  expect(tab.open.mock.calls[0]?.[1].aborted).toBe(true)
  expect(tab.visible()).toBe(false)
})

test('a late enrollment cannot overwrite a concurrent forget even without a notification', async () => {
  const pending = Promise.withResolvers<void>()
  const tab = mount()
  tab.open.mockReturnValueOnce(pending.promise)
  await tab.submit()
  await poll(() => expect(tab.open).toHaveBeenCalledOnce())
  await stopTrust(account.did, true, account.binding)
  pending.resolve()
  await tab.entry()
  expect(tab.visible()).toBe(false)
  expect(await trusted()).toBe(false)
  expect(tab.open.mock.calls[0]?.[1].aborted).toBe(true)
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
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const closing = tab.panel.value!.lock()
  expect(tab.open.mock.calls[0]?.[1].aborted).toBe(true)
  await expect(closing).resolves.toBe(true)
  await tab.entry()
  expect(tab.visible()).toBe(false)
})

test('a late IndexedDB open cannot commit a timed-out Forget; retry remains usable', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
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
  await tab.panel.value!.lock()
  void tab.browser.forget()
  expect(tab.open.mock.calls[0]![1].aborted).toBe(true)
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
  const first = mount()
  await first.submit()
  await poll(() => expect(first.visible()).toBe(true))
  const other = mount()
  await poll(() => expect(other.visible()).toBe(true))
  const closing = first.panel.value!.lock()
  expect(first.open.mock.calls[0]![1].aborted).toBe(true)
  expect(other.open.mock.calls[0]![1].aborted).toBe(false)
  await nextTick()
  expect(other.root.innerText).not.toContain('Automatic unlock paused')
  await closing
  expect(other.visible()).toBe(true)
  expect(first.button('Resume automatic unlock')).toBeUndefined()
  expect(first.button('Try again')).toBeDefined()
  expect(first.visible()).toBe(false)
  const reloaded = mount()
  await poll(() => expect(reloaded.visible()).toBe(true))
  void first.browser.forget()
  await poll(async () => expect(await trustState()).toBe('none'))
  expect(reloaded.visible()).toBe(false)
  expect(first.root.innerText).not.toContain('Reloading may reopen')
  const after = mount()
  await after.entry()
  expect(after.open).not.toHaveBeenCalled()
})

test('failed deletion locks immediately but keeps Forget available until a successful retry', async () => {
  const tab = mount()
  await tab.submit()
  await poll(() => expect(tab.visible()).toBe(true))
  const other = mount()
  await poll(() => expect(other.visible()).toBe(true))
  const channel = new BroadcastChannel('at-fire-sync:library')
  const notices: string[] = []
  channel.onmessage = ({ data }) => {
    if (data.did === account.did) notices.push(data.phase ?? (data.forget ? 'forgotten' : 'paused'))
  }
  try {
    await tab.panel.value!.lock()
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
  } finally {
    channel.close()
  }
})

test.each(['channel', 'storage'])(
  'another document can lock through %s notices',
  async (method) => {
    if (method === 'storage') vi.stubGlobal('BroadcastChannel', undefined)
    const tab = mount()
    await tab.submit()
    await poll(() => expect(tab.visible()).toBe(true))
    const key = 'at-fire-sync:library'
    const notice = { did: account.did, binding: account.binding, forget: false }
    if (method === 'storage') {
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify(notice) }))
    } else {
      const channel = new BroadcastChannel(key)
      channel.postMessage(notice)
      channel.close()
    }
    await tab.entry()
    expect(tab.open.mock.calls[0]?.[1].aborted).toBe(true)
  },
)

test('cancelling the native passkey prompt aborts the request and ignores a late credential', async () => {
  const pending = Promise.withResolvers<unknown>()
  const get = vi.fn((_options: CredentialRequestOptions) => pending.promise)
  vi.stubGlobal('PublicKeyCredential', {})
  vi.stubGlobal('navigator', { credentials: { get } })
  const envelope = { id: 'YQ', salt: 'YQ', iv: 'YQ', ciphertext: 'YQ' }
  vi.stubGlobal('fetch', async () => Response.json({ did: account.did, entries: [{ envelope }] }))
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  const tab = mount()
  await tab.entry()
  await poll(() => expect(tab.button('Continue with passkey')).toBeDefined())
  tab.button('Continue with passkey')!.click()
  await poll(() => expect(get).toHaveBeenCalledOnce())
  const signal = get.mock.calls[0]![0].signal
  expect(signal?.aborted).toBe(false)
  await page.getByRole('button', { name: 'Cancel' }).click()
  expect(signal?.aborted).toBe(true)
  const extensions = vi.fn(() => ({ prf: { results: { first: new Uint8Array(32).buffer } } }))
  pending.resolve({ id: envelope.id, getClientExtensionResults: extensions })
  await tab.entry()
  expect(extensions).not.toHaveBeenCalled()
  expect(decrypt).not.toHaveBeenCalled()
  expect(tab.open).not.toHaveBeenCalled()
})

test('a PRF passkey can enroll by default', async () => {
  const registration = { id: 'YQ', salt: 'YQ' }
  vi.stubGlobal('PublicKeyCredential', {})
  vi.stubGlobal('navigator', {
    credentials: {
      get: async () => ({
        id: registration.id,
        getClientExtensionResults: () => ({
          prf: { results: { first: new Uint8Array(32).fill(9).buffer } },
        }),
      }),
    },
  })
  const envelope = await wrap(account.did, registration, value)
  const request = fetch
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    path === '/passkey/load'
      ? Promise.resolve(Response.json({ did: account.did, entries: [{ envelope }] }))
      : request(path, init),
  )
  const tab = mount()
  await tab.entry()
  await poll(() => expect(tab.button('Continue with passkey')).toBeDefined())
  expect(tab.root.querySelectorAll('button.primary')).toHaveLength(1)
  expect(tab.root.querySelector('button.primary')).toBe(tab.button('Continue with passkey'))
  expect(tab.root.innerText).not.toContain('Or choose your saved .txt file')
  const alternative = [...tab.root.querySelectorAll('summary')].find((item) =>
    item.textContent?.includes('recovery key instead'),
  )
  alternative!.click()
  expect(tab.root.innerText).toContain('Or choose your saved .txt file')
  tab.button('Continue with passkey')!.click()
  await poll(() => expect(tab.visible()).toBe(true))
  expect(tab.open.mock.calls[0]?.[0].root.keyId).toBe(account.keyId)
  expect(await trusted()).toBe(true)
})
