import { expect, onTestFinished, test, vi } from 'vitest'
import { poll } from '../../../test/support/poll'
import { visit } from '../../../test/support/mount-browser'
import { cdp, page, userEvent } from 'vitest/browser'
import { createApp, h, reactive } from 'vue'
import { useLibrary } from '../../composables/useLibrary'
import { forgetBrowser } from '../../../src/client/browser-access'
import { derive } from '../../../src/client/keys.js'
import type { LibraryCache } from '../../../src/client/library-cache'
import { stopTrust } from '../../../src/client/library-trust'
import { unlockKey } from '../../../src/client/verify'
import { zenLibrary } from '../../../src/client/zen-source'
import { sample, sampleZen } from '../../../src/client/bookmark-sample.js'
import { previewLibrary } from '../../../src/client/library/preview'
import { mountedReader } from '../../../src/client/library/baseline'
import { createSession } from '../../../src/client/library/session'
import { prepareUnlock } from '../../../src/client/library-unlock'
import type { LibraryView } from '../../../src/client/library/controller'
import Page from './Page.vue'
import '../../assets/css/base.css'

// Keep the unlock panel, controller, shell and editors real. Use the same
// in-memory record sources as the demo in place of a personal Space.
vi.mock('../../../src/client/verify', () => ({ unlockKey: vi.fn() }))
vi.mock('../../../src/client/library/preview', async (original) => {
  const actual = await original<typeof import('../../../src/client/library/preview')>()
  return { previewLibrary: vi.fn(actual.previewLibrary) }
})
let cacheRead: LibraryCache['read'] | undefined
vi.mock('../../../src/client/library-cache', async (original) => {
  const actual = await original<typeof import('../../../src/client/library-cache')>()
  return {
    ...actual,
    createLibraryCache(...args: Parameters<typeof actual.createLibraryCache>) {
      const cache = actual.createLibraryCache(...args)
      return cacheRead ? { ...cache, read: cacheRead } : cache
    },
  }
})
vi.mock('../../../src/client/passkey.js', async (original) => ({
  ...(await original<typeof import('../../../src/client/passkey.js')>()),
  supported: async () => true,
}))
vi.mock('../../../src/client/bookmark-sample.js', async (original) => {
  const samples = await original<typeof import('../../../src/client/bookmark-sample.js')>()
  return {
    ...samples,
    sampleZen() {
      const load = samples.sampleZen()
      return async () => {
        const next = nextZen
        nextZen = undefined
        return next ? next() : load()
      }
    },
  }
})

function folderSnapshot(id: string, title: string, children: string[] = []) {
  return { rows: [{ id, value: { kind: 'folder', title, children } }], unreadable: 0 }
}

function zenSpace(id: string, name: string, options: { children?: string[]; live?: boolean } = {}) {
  return [id, { id, kind: 'space', data: { name, children: [], ...options } }] as const
}

const emptyProjects = () => zenLibrary(new Map([zenSpace('empty', 'Projects')]))

vi.mock('../../../src/client/bookmark-source.ts', async (original) => {
  return {
    ...(await original<typeof import('../../../src/client/bookmark-source.ts')>()),
    bookmarkSource(_open: unknown, _signal: AbortSignal, _progress: unknown, cache?: LibraryCache) {
      const open = sample()
      // Exercise the production cache handoff before returning fixture rows.
      const reader = mountedReader('bookmarks', _signal, cache)
      return async () => {
        reads.push({ view: 'bookmarks', cache, ...(cache && { signal: _signal }) })
        await reader.beforeOpen()
        const api = await open()
        const fixture = nextBookmarks
        nextBookmarks = undefined
        if (fixture) return { api, hasZen: true, ...fixture }
        return { api, rows: api.scan(), unreadable: 0, hasZen: true }
      }
    },
  }
})
vi.mock('../../../src/client/zen-source.ts', async (original) => ({
  ...(await original<typeof import('../../../src/client/zen-source.ts')>()),
  zenSource: (_options: unknown, _root: unknown, _signal: AbortSignal, cache?: LibraryCache) => {
    const open = sampleZen()
    return async () => {
      reads.push({ view: 'zen', cache, ...(cache && { signal: _signal }) })
      return open()
    }
  },
}))

type ZenFixture = ReturnType<typeof zenLibrary>
const reads: { view: 'bookmarks' | 'zen'; cache?: LibraryCache; signal?: AbortSignal }[] = []
let nextZen: (() => ZenFixture | Promise<ZenFixture>) | undefined
let nextBookmarks: ReturnType<typeof folderSnapshot> | undefined

const recoveryKey = '1700000000000-' + 'A'.repeat(86)

async function mount(
  path: '/bookmarks' | '/zen' | '/bookmarks?demo',
  {
    viewport = [1150, 760],
    remember = false,
    passkeyOnReturn = false,
  }: {
    viewport?: [number, number]
    remember?: boolean | 'available'
    passkeyOnReturn?: boolean
  } = {},
) {
  await page.viewport(...viewport)
  const demo = path.includes('?demo')
  const account = {
    did: `did:example:${crypto.randomUUID()}`,
    binding: 'original',
    name: 'alice.example.org',
    keyId: (await derive(recoveryKey.match(/^(\d+)-(.+)$/))).kid,
    trustBinding: remember ? 'test-link' : undefined,
  }
  const requests = vi.fn(async (path: string, _init: RequestInit) =>
    path === '/api/workspace/summary'
      ? Response.json({ collections: { bookmarks: {}, spaces: {} } })
      : noContent(),
  )
  const route = reactive({ path })
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('useLibrary', useLibrary)
  vi.stubGlobal('fetch', requests)
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({
    render: () =>
      h(Page, {
        account: demo ? undefined : account,
        zenOnly: route.path === '/zen',
        onLibraryView(view: 'bookmarks' | 'zen') {
          route.path = `/${view}`
          history.pushState({}, '', route.path)
        },
      }),
  })
  visit(path, {})
  function traverse() {
    if (location.pathname === '/bookmarks' || location.pathname === '/zen')
      route.path = location.pathname
  }
  window.addEventListener('popstate', traverse)
  for (const [file, component] of Object.entries(
    import.meta.glob('./*.vue', { eager: true, import: 'default' }),
  ))
    app.component('Library' + file.slice(2, -4), component as import('vue').Component)
  onTestFinished(async () => {
    reads.length = 0
    cacheRead = undefined
    vi.mocked(previewLibrary).mockReset()
    nextZen = undefined
    nextBookmarks = undefined
    app.unmount()
    window.removeEventListener('popstate', traverse)
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    if (remember) await stopTrust(account.did, true)
  })
  app.mount(container)
  if (!demo) {
    await poll(
      () => expect(container.querySelector<HTMLInputElement>('#backup')?.readOnly).toBe(false),
      { timeout: 5000 },
    )
    expect(container.querySelector('#entry')?.textContent).not.toContain(account.name)
    await submitKey()
  }
  await expect.element(path === '/zen' ? refresh() : page.getByRole('searchbox')).toBeVisible()
  if (!demo) requests.mockClear()
  if (passkeyOnReturn)
    requests.mockImplementation(async (url) =>
      url === '/passkey/load'
        ? Response.json({ did: account.did, entries: [{ name: 'Test passkey' }] })
        : noContent(),
    )
  return Object.assign(requests, { forget: () => forgetBrowser(account.did, account.binding) })
}

const noContent = () => new Response(null, { status: 204 })
const refresh = () => page.getByRole('button', { name: 'Refresh', exact: true })
const keyInput = () => page.getByLabelText('Recovery key', { exact: true })
const otherBookmarks = () => page.getByRole('button', { name: 'Other Bookmarks', exact: true })
const saveFonts = () =>
  page.getByRole('button', { name: 'Save to Firefox bookmarks… Google Fonts' })
const browserOptions = () => page.getByRole('button', { name: /Browser options/ })
const zenLink = () => page.getByRole('link', { name: 'Zen Spaces', exact: true })
const zenFilter = () => page.getByRole('searchbox', { name: 'Filter tabs in this space' })

async function openZen() {
  await zenLink().click()
  const filter = zenFilter()
  await expect.element(filter).toBeVisible()
  return filter
}

async function submitKey() {
  await keyInput().fill(recoveryKey)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
}

async function expectLocked(hidden = '#library, #folders') {
  await expect.element(page.getByRole('button', { name: 'Continue' })).toBeEnabled()
  expect(document.querySelector(hidden)).toBeNull()
}

async function signOut() {
  await browserOptions().click()
  await page.getByRole('button', { name: 'Sign out of this browser' }).click()
}

async function restoreFromBackForwardCache() {
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
  await expect.element(page.getByRole('searchbox')).not.toBeInTheDocument()
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
}

function makeLibraryScrollable() {
  const style = document.createElement('style')
  style.textContent = '#library { min-height: 2400px }'
  document.head.append(style)
  onTestFinished(() => style.remove())
}

function pop(path: string, state: unknown) {
  history.replaceState(state, '', path)
  window.dispatchEvent(new PopStateEvent('popstate', { state }))
}

function delayPreview() {
  const delayed = Promise.withResolvers<Awaited<ReturnType<typeof previewLibrary>>>()
  vi.mocked(previewLibrary).mockReturnValueOnce(delayed.promise)
  return () => delayed.resolve({ zenOnly: false, rows: [], hasZen: false, unreadable: 0 })
}

test.each(['pending', 'displayed', 'decode-only'])(
  'a %s preview timeout cannot withdraw a live controller',
  async (phase) => {
    const previewOwner = new AbortController()
    const owner = new AbortController()
    const entry = history.state
    let view: LibraryView | undefined
    const session = createSession(
      {},
      (next) => {
        view = next
      },
      () => {},
    )
    onTestFinished(() => {
      session.lock()
      reads.length = 0
      vi.mocked(previewLibrary).mockReset()
      history.replaceState(entry, '')
    })
    const prepared = await prepareUnlock(
      { did: 'test', binding: 'test' },
      recoveryKey,
      owner.signal,
    )
    const cache: LibraryCache = { read: async () => undefined, write: async () => {} }
    const resolve = delayPreview()
    const decodeOnly = phase === 'decode-only'
    const preview = session.preview(
      { root: prepared.root, cache: { read: cache.read } },
      owner.signal,
      previewOwner.signal,
    )
    const [input, controllerSignal] = vi.mocked(previewLibrary).mock.calls.at(-1)!
    expect(input.previewSignal).toBe(previewOwner.signal)
    expect(controllerSignal).not.toBe(previewOwner.signal)
    if (phase === 'displayed') {
      resolve()
      expect(await preview).toBe(true)
    } else if (decodeOnly) {
      previewOwner.abort()
      resolve()
      expect(await preview).toBe(false)
      expect(view).toBeUndefined()
      expect(controllerSignal.aborted).toBe(false)
    }
    const original = view?.actions
    await session.open({ ...prepared, cache }, owner.signal)
    previewOwner.abort()
    expect(reads.at(-1)?.signal).toBe(controllerSignal)
    if (phase === 'pending') {
      resolve()
      expect(await preview).toBe(false)
    } else if (!decodeOnly) {
      expect(view?.state.preview).toBe(true)
      expect(view?.actions).toBe(original)
    }
    session.confirm()
    expect(view?.state.items.has('toolbar')).toBe(true)
    expect(view?.state.preview).toBeFalsy()
    owner.abort()
    expect(view).toBeUndefined()
  },
)

async function reopenPreview(path: '/bookmarks' | '/zen') {
  const requests = await mount(path, { remember: true })
  history.replaceState({}, '', path)
  const check = Promise.withResolvers<Response>()
  const final = Promise.withResolvers<Response>()
  let checks = 0
  requests.mockImplementation(async (url, init) => {
    if (url === '/api/bookmarks/session' && !new Headers(init.headers).has('x-library-preview'))
      return ++checks === 1 ? check.promise : final.promise
    return noContent()
  })
  if (path === '/zen') {
    const { save: _save, ...zen } = await sampleZen()()
    vi.mocked(previewLibrary).mockResolvedValueOnce({ zenOnly: true, zen })
  } else {
    const api = await sample()()
    const rows = [...api.scan()].map((row) => ({ ...row, modified: 1 }))
    vi.mocked(previewLibrary).mockResolvedValueOnce({
      zenOnly: false,
      rows,
      unreadable: 0,
      hasZen: true,
    })
  }
  await restoreFromBackForwardCache()
  await expect.element(page.getByText(/Updating… Read-only preview/)).toBeVisible()
  const [input, signal] = vi.mocked(previewLibrary).mock.calls.at(-1)!
  expect(input.previewSignal).toBeInstanceOf(AbortSignal)
  expect(input.previewSignal).not.toBe(signal)
  expect(Object.keys(input.cache)).toEqual(['read'])
  return {
    async load() {
      check.resolve(noContent())
      await poll(() => expect(checks).toBe(2))
      expect(reads.at(-1)?.cache).toBe(input.cache)
      expect(reads.at(-1)?.cache?.read).toBe(input.cache.read)
      expect(reads.at(-1)?.signal).toBe(signal)
    },
    finish(status = 204) {
      check.resolve(noContent())
      final.resolve(new Response(null, { status }))
    },
    check,
    signal,
    requests,
  }
}

test('cached bookmarks stay read-only through final verification and promote in place', async () => {
  const preview = await reopenPreview('/bookmarks')
  const folders = page.getByRole('button', { name: 'Folder tree' })
  await expect.element(folders).toHaveAttribute('aria-expanded', 'false')
  makeLibraryScrollable()
  await otherBookmarks().click()
  const folder = history.state
  await userEvent.keyboard('/')
  const search = page.getByRole('searchbox')
  const field = search.element()
  await search.fill('Internet Archive')
  const entry = history.state
  expect(JSON.stringify(entry)).not.toContain('Internet Archive')
  await expect.element(page.getByRole('link', { name: 'Internet Archive' })).toBeVisible()
  await preview.load()
  await expect.element(page.getByRole('button', { name: 'New', exact: true })).toBeDisabled()
  expect(document.querySelector('#rows .more')).toBeNull()
  expect(field.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }))).toBe(
    false,
  )
  scrollTo(0, 320)
  await new Promise(requestAnimationFrame)
  preview.finish()
  await expect.element(page.getByRole('button', { name: 'New', exact: true })).toBeEnabled()
  expect(document.activeElement).toBe(field)
  await expect.element(folders).toHaveAttribute('aria-expanded', 'false')
  expect(scrollY).toBe(320)
  expect(history.state.view).toBe(entry.view)
  await expect.element(search).toHaveValue('Internet Archive')
  pop('/bookmarks', folder)
  await expect.element(search).toHaveValue('')
  expect(document.querySelector('#trail h2')).toHaveTextContent('Other Bookmarks')
  pop('/bookmarks', entry)
  await expect.element(search).toHaveValue('Internet Archive')
})

test('Zen preview preserves the selected space and filter when writes become available', async () => {
  const preview = await reopenPreview('/zen')
  await page.getByRole('button', { name: 'Personal' }).click()
  await page.getByRole('searchbox').fill('OpenStreetMap')
  await expect.element(page.getByRole('link', { name: /OpenStreetMap/ })).toBeVisible()
  const save = page.getByRole('button', { name: /Save to Firefox bookmarks/ })
  await expect.element(save).not.toBeInTheDocument()
  await preview.load()
  await expect.element(save).not.toBeInTheDocument()
  preview.finish()
  await expect.element(save).toBeVisible()
  await expect.element(page.getByRole('searchbox')).toHaveValue('OpenStreetMap')
  await expect
    .element(page.getByRole('button', { name: 'Personal' }))
    .toHaveAttribute('aria-pressed', 'true')
})

test('a removed cached result returns keyboard focus to the trail', async () => {
  const preview = await reopenPreview('/bookmarks')
  await page.getByRole('searchbox').fill('Internet Archive')
  await userEvent.keyboard('{ArrowDown}')
  await expect.element(page.getByRole('link', { name: 'Internet Archive' })).toHaveFocus()
  nextBookmarks = { rows: [], unreadable: 0 }
  await preview.load()
  preview.finish()
  await poll(() => expect(document.activeElement?.id).toBe('trail'))
  await expect.element(page.getByRole('searchbox')).toHaveValue('Internet Archive')
})

test('a preview timeout leaves the cancelled read for the live library to consume once', async () => {
  await mount('/bookmarks', { remember: true })
  const stalled = Promise.withResolvers<undefined>()
  const read = vi.fn((name: string) =>
    name === 'bookmarks' ? stalled.promise : Promise.resolve(undefined),
  )
  cacheRead = read
  onTestFinished(() => stalled.resolve(undefined))
  await restoreFromBackForwardCache()
  const search = page.getByRole('searchbox')
  await expect.element(search).toBeVisible()
  const [input, signal] = vi.mocked(previewLibrary).mock.calls[0]!
  expect(input.previewSignal?.aborted).toBe(true)
  const live = reads.at(-1)!
  expect(live.signal).toBe(signal)
  expect(signal.aborted).toBe(false)
  expect(live.cache?.read).toBe(read)
  expect(read.mock.calls.filter(([name]) => name === 'bookmarks')).toHaveLength(1)
  await search.fill('Internet Archive')
  stalled.resolve(undefined)
  await new Promise(requestAnimationFrame)
  await expect.element(page.getByRole('link', { name: 'Internet Archive' })).toBeVisible()
  await expect.element(page.getByRole('button', { name: 'New', exact: true })).toBeEnabled()
  expect(read.mock.calls.filter(([name]) => name === 'bookmarks')).toHaveLength(1)
  expect(read.mock.calls.filter(([name]) => name === 'spaces').length).toBeLessThanOrEqual(1)
})

test('a late cached read cannot replace the next view after traversal', async () => {
  await mount('/bookmarks', { remember: true })
  const resolve = delayPreview()
  await restoreFromBackForwardCache()
  await poll(() => expect(previewLibrary).toHaveBeenCalledOnce())
  const signal = vi.mocked(previewLibrary).mock.calls[0]![1]
  pop('/zen', {})
  const filter = zenFilter()
  await expect.element(filter).toBeVisible()
  expect(signal.aborted).toBe(true)
  resolve()
  await new Promise(requestAnimationFrame)
  await expect.element(filter).toBeVisible()
  expect(document.querySelector('#folders')).toBeNull()
})

test.each([
  { path: '/bookmarks', failure: 'final verification' },
  { path: '/zen', failure: 'live read' },
] as const)('withdraws the $path preview after failed $failure', async ({ path }) => {
  const preview = await reopenPreview(path)
  if (path === '/bookmarks') {
    await preview.load()
    preview.finish(503)
  } else {
    nextZen = () => {
      throw Error('Unavailable')
    }
    preview.check.resolve(noContent())
  }
  await expect.element(page.getByRole('button', { name: 'Try again' })).toBeEnabled()
  expect(document.querySelector('#library, #folders, #zen')).toBeNull()
})

test('Forget during preview removes private content before a late verification succeeds', async () => {
  const preview = await reopenPreview('/bookmarks')
  await preview.requests.forget()
  await expect.element(page.getByRole('button', { name: 'Continue' })).toBeEnabled()
  preview.finish()
  await new Promise(requestAnimationFrame)
  expect(document.querySelector('#library, #folders')).toBeNull()
})

function pendingStaleLogout(requests: Awaited<ReturnType<typeof mount>>) {
  const reply = Promise.withResolvers<Response>()
  requests.mockImplementation(async (url) =>
    url === '/settings/logout' ? reply.promise : noContent(),
  )
  return () =>
    reply.resolve(
      new Response(null, { status: 403, headers: { 'X-AT-Sync-Error': 'stale_session' } }),
    )
}

test.each(['/bookmarks', '/zen'] as const)(
  'sign-out hides the %s preview before logout responds; late verification cannot reopen it',
  async (path) => {
    const preview = await reopenPreview(path)
    const bookmarks = path === '/bookmarks'
    const title = bookmarks ? 'Internet Archive' : 'Google Fonts'
    if (bookmarks) {
      await page.getByRole('searchbox').fill(title)
      expect(document.querySelector('.views')).not.toBeNull()
    } else {
      // Exercise cancellation after the live snapshot has already been staged.
      await preview.load()
    }
    const result = page.getByRole('link', { name: new RegExp(title) })
    await expect.element(result).toBeVisible()
    const rejectLogout = pendingStaleLogout(preview.requests)
    await signOut()
    expect(preview.requests).toHaveBeenCalledWith(
      '/settings/logout',
      expect.objectContaining({ method: 'POST' }),
    )
    function expectHidden() {
      expect(document.querySelector('#library, #folders, #zen')).toBeNull()
      expect(document.body.textContent).not.toContain(title)
    }
    expectHidden()
    preview.finish()
    await new Promise(requestAnimationFrame)
    expectHidden()

    rejectLogout()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn’t sign out.')
    expectHidden()
    // Prove the saved key is still usable, beyond the presence of a Retry button.
    await page.getByRole('button', { name: 'Try again' }).click()
    if (bookmarks) await page.getByRole('searchbox').fill(title)
    await expect.element(result).toBeVisible()
    await expect.element(refresh()).toBeEnabled()
  },
)

test('switching away from a preview cancels its pending verification', async () => {
  const preview = await reopenPreview('/bookmarks')
  await zenLink().click()
  await poll(() => expect(preview.signal.aborted).toBe(true))
  preview.finish()
  await expect.element(zenFilter()).toBeVisible()
  expect(document.querySelector('#folders')).toBeNull()
})

async function lockData() {
  const menu = document.querySelector<HTMLButtonElement>('button[aria-controls="workspace-menu"]')
  if (menu?.getClientRects().length && menu.getAttribute('aria-expanded') !== 'true') menu.click()
  await browserOptions().click()
  await page.getByRole('button', { name: 'Lock Sync data' }).click()
}
async function expectNoTrustedControls() {
  await expect
    .element(page.getByRole('button', { name: /^(Pause\b|Lock$)/ }))
    .not.toBeInTheDocument()
}

test.each(['folder', 'Zen'])(
  'Back from %s after Lock clears the typed key once',
  async (destination) => {
    const requests = await mount('/bookmarks', { remember: 'available' })
    const bookmarkEntry = history.state
    if (destination === 'folder') {
      await otherBookmarks().click()
      expect(history.state.view).not.toBe(bookmarkEntry.view)
    } else {
      await openZen()
    }
    await lockData()
    await keyInput().fill(recoveryKey)
    requests.mockClear()
    pop('/bookmarks', bookmarkEntry)
    await expectLocked()
    await expect.element(keyInput()).toHaveValue('')
    expect(requests.mock.calls.map(([url]) => url)).toEqual(['/passkey/load'])
  },
)

test('Back within Bookmarks cancels pending verification after Lock', async () => {
  const requests = await mount('/bookmarks')
  const root = history.state
  await otherBookmarks().click()
  await lockData()
  const check = Promise.withResolvers<Response>()
  requests.mockClear().mockReturnValueOnce(check.promise)
  await submitKey()
  await poll(() => expect(requests.mock.calls[0]?.[0]).toBe('/api/bookmarks/session'))
  const signal = requests.mock.calls[0]![1].signal
  pop('/bookmarks', root)
  await expect.element(page.getByRole('button', { name: 'Continue' })).toBeEnabled()
  expect(signal?.aborted).toBe(true)
  check.resolve(noContent())
  await new Promise(requestAnimationFrame)
  expect(document.querySelector('#library, #folders')).toBeNull()
  await expect.element(keyInput()).toHaveValue('')
})

test('Forward cancels an outstanding passkey request before it opens a controller', async () => {
  const requests = await mount('/bookmarks', { remember: 'available', passkeyOnReturn: true })
  const bookmarkEntry = history.state
  await openZen()
  const zenEntry = history.state
  await lockData()
  pop('/bookmarks', bookmarkEntry)
  const result = Promise.withResolvers<string>()
  vi.mocked(unlockKey).mockReturnValueOnce(result.promise)
  await page.getByRole('button', { name: 'Continue with passkey' }).click()
  await expect.element(page.getByText('Unlocking…')).toBeVisible()
  requests.mockClear()
  pop('/zen', zenEntry)
  await expect.element(page.getByRole('heading', { name: 'Zen Spaces' })).toBeVisible()
  await expect.element(page.getByRole('button', { name: 'Continue with passkey' })).toBeEnabled()
  result.resolve(recoveryKey)
  await result.promise
  await new Promise(requestAnimationFrame)
  expect(requests.mock.calls.map(([url]) => url)).toEqual(['/passkey/load'])
  expect(document.querySelector('#library, #folders')).toBeNull()
})

test('Back and Forward restore each scroll position only after the verified rows mount', async () => {
  makeLibraryScrollable()
  const requests = await mount('/bookmarks')
  const bookmarkEntry = history.state
  scrollTo(0, 540)
  await new Promise(requestAnimationFrame)
  expect(scrollY).toBe(540)
  await openZen()
  const zenEntry = history.state
  scrollTo(0, 310)
  await new Promise(requestAnimationFrame)
  expect(scrollY).toBe(310)
  const check = Promise.withResolvers<Response>()
  requests.mockResolvedValueOnce(noContent()).mockReturnValueOnce(check.promise)
  pop('/bookmarks', bookmarkEntry)
  await poll(() => expect(requests).toHaveBeenCalledTimes(4))
  expect(document.querySelector('#library')).toBeNull()
  window.dispatchEvent(new Event('scroll'))
  check.resolve(noContent())
  await expect
    .element(page.getByRole('searchbox', { name: 'Search all bookmarks' }))
    .toBeInTheDocument()
  expect(scrollY).toBe(540)
  pop('/zen', zenEntry)
  await expect.element(zenFilter()).toBeInTheDocument()
  expect(scrollY).toBe(310)
})

test('temporary access follows library links and Back/Forward without exposing private history', async () => {
  const requests = await mount('/bookmarks')
  const search = page.getByRole('searchbox', { name: 'Search all bookmarks' })
  await search.fill('Internet Archive')
  const bookmarkEntry = history.state
  expect(JSON.stringify(bookmarkEntry)).not.toContain('Internet Archive')
  expect(JSON.stringify(bookmarkEntry)).not.toContain(recoveryKey)
  const filter = await openZen()
  expect(document.querySelector('#folders')).toBeNull()
  expect(location.pathname).toBe('/zen')
  expect(requests.mock.calls.map(([url]) => url)).toEqual([
    '/api/bookmarks/session',
    '/api/bookmarks/session',
  ])
  const zenEntry = history.state
  pop('/bookmarks', bookmarkEntry)
  await expect.element(search).toHaveValue('Internet Archive')
  expect(history.state.view).toBe(bookmarkEntry.view)
  pop('/zen', zenEntry)
  await expect.element(filter).toBeVisible()
  await page.getByRole('link', { name: 'Bookmarks', exact: true }).click()
  await expect.element(search).toHaveValue('')
  await lockData()
  pop('/zen', zenEntry)
  await expect.element(page.getByRole('button', { name: 'Continue' })).toBeVisible()
  expect(document.querySelector('#library, #folders')).toBeNull()
})

test('Back during a Zen read discards the response and returns to the unlocked folder', async () => {
  await mount('/bookmarks')
  await otherBookmarks().click()
  const entry = history.state
  const response = Promise.withResolvers<ZenFixture>()
  const read = vi.fn(() => response.promise)
  nextZen = read
  await zenLink().click()
  await poll(() => expect(read).toHaveBeenCalledOnce())
  pop('/bookmarks', entry)
  await poll(() =>
    expect(document.querySelector('a[href="/bookmarks"][aria-current="page"]')).not.toBeNull(),
  )
  expect(document.querySelector('#library, #folders')).toBeNull()
  response.resolve(emptyProjects())
  await expect.element(page.getByRole('link', { name: 'Internet Archive' })).toBeVisible()
  expect(document.querySelector('#trail h2')?.textContent).toBe('Other Bookmarks')
  expect(document.querySelector('#zen, #entry')).toBeNull()
})

test('a failed live check removes the old view and prevents opening the destination', async () => {
  nextZen = emptyProjects
  const requests = await mount('/zen')
  const check = Promise.withResolvers<Response>()
  requests.mockReturnValueOnce(check.promise)
  await page.getByRole('link', { name: 'Open bookmarks' }).click()
  await expect.element(page.getByText('Opening bookmarks…')).toBeVisible()
  expect(document.querySelector('#library, #folders')).toBeNull()
  check.resolve(new Response(null, { status: 403 }))
  await expect.element(page.getByText(/sign-in or Sync account changed/)).toBeVisible()
  await expect.element(page.getByRole('button', { name: 'Continue' })).toBeVisible()
  expect(document.querySelector('#library, #folders')).toBeNull()
})

test.each([204, 403])(
  'a trusted switch gates the local Zen preview and waits for final verification (%i)',
  async (status) => {
    const requests = await mount('/bookmarks', { remember: true })
    const first = Promise.withResolvers<Response>()
    const last = Promise.withResolvers<Response>()
    requests.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise)
    vi.mocked(previewLibrary).mockResolvedValueOnce({ zenOnly: true, zen: emptyProjects() })
    await zenLink().click()
    await poll(() => expect(previewLibrary).toHaveBeenCalledOnce())
    expect(document.querySelector('#library, #folders')).toBeNull()
    first.resolve(noContent())
    await expect.element(page.getByText(/Updating… Read-only preview/)).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Projects' })).toBeVisible()
    const content = document.querySelector('#library')
    last.resolve(new Response(null, { status }))
    if (status === 204) {
      await expect.element(refresh()).toBeEnabled()
      expect(document.querySelector('#library')).toBe(content)
      await expect.element(page.getByRole('button', { name: 'Personal' })).toBeVisible()
    } else {
      await expect.element(page.getByText(/sign-in or Sync account changed/)).toBeVisible()
      expect(document.querySelector('#library, #folders, #zen')).toBeNull()
    }
  },
)

test('trusted reads share the panel cache across views; new access after Lock never inherits it', async () => {
  const { forget } = await mount('/bookmarks', { remember: true })
  const cache = reads.find((read) => read.view === 'bookmarks')?.cache
  expect(cache).toBeDefined()
  const filter = await openZen()
  expect(reads.find((read) => read.view === 'zen')?.cache).toBe(cache)
  await forget()
  await expectLocked()
  reads.length = 0
  await submitKey()
  await expect.element(filter).toBeVisible()
  await page.getByRole('link', { name: 'Bookmarks', exact: true }).click()
  await expect.element(page.getByRole('searchbox', { name: 'Search all bookmarks' })).toBeVisible()
  expect(reads[0]?.cache).toBeDefined()
  expect(reads[0]?.cache).not.toBe(cache)
  expect(reads[1]?.cache).toBe(reads[0]?.cache)
})

test('trusted Bookmarks reopen automatically until Forget clears the library and saved key', async () => {
  const { forget } = await mount('/bookmarks', { remember: true })
  await expectNoTrustedControls()
  await restoreFromBackForwardCache()
  await expect.element(page.getByRole('searchbox')).toBeVisible()
  await forget()
  await expectLocked()
  await restoreFromBackForwardCache()
  await expectLocked('#entry .saved, #library, #folders')
})

test('mobile Zen can lock again after a new unlock', async () => {
  const { forget } = await mount('/zen', { viewport: [375, 700], remember: true })
  await expectNoTrustedControls()
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await expect.element(browserOptions()).toBeVisible()
  await expectNoTrustedControls()
  await forget()
  await expectLocked('dialog[open], #library')
  await submitKey()
  await expect.element(page.getByRole('searchbox')).toBeVisible()
  await lockData()
  await expectLocked('#library, #entry .saved')
})

async function newBookmark(create = page.getByRole('button', { name: 'New' })) {
  await create.click()
  await page.getByRole('button', { name: 'Bookmark', exact: true }).click()
  expect(document.querySelector('dialog select')).toHaveValue('unfiled')
}

test('Bookmarks opens at the root, creates in Other Bookmarks and stays open on resume', async () => {
  const requests = await mount('/bookmarks')
  expect(document.querySelector('#trail h2')?.textContent).toBe('Firefox bookmarks')
  await expect.element(page.getByText('4 folders')).toBeVisible()
  expect(document.querySelector('#default-folder')).toBeVisible()
  expect(document.querySelector('#new-destination')).not.toBeVisible()
  expect(document.querySelector('#find')).toHaveAttribute('placeholder', 'Search all bookmarks')
  expect(document.querySelector('.bookmark-shortcuts')).toBeNull()
  await expect.element(page.getByRole('button', { name: 'New' })).toBeEnabled()
  await newBookmark()
  await page.getByLabelText('URL', { exact: true }).fill('https://example.org/new')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.element(page.getByRole('link', { name: 'example.org' })).toBeVisible()
  await expect.poll(() => document.querySelector('.revealed:not(.pending)')).toBeTruthy()
  const reveal = getComputedStyle(document.querySelector('.revealed')!)
  expect(reveal.animationDuration).toBe('0.45s')
  expect(reveal.animationIterationCount).toBe('1')
  expect(getComputedStyle(document.querySelector('#notice')!, '::before').animationName).toBe(
    'af-confirm',
  )
  expect(document.querySelector('#trail h2')?.textContent).toBe('Other Bookmarks')
  await page.getByRole('button', { name: 'Actions for example.org' }).click()
  await page.getByRole('button', { name: 'Send to Zen…' }).click()
  await page.getByRole('button', { name: 'Pin tab' }).click()
  await expect.element(page.getByText('Pinned in Zen: Studio.')).toBeVisible()
  expect(document.querySelector('#trail h2')?.textContent).toBe('Other Bookmarks')
  requests.mockClear()
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 60_000)
  document.dispatchEvent(new Event('visibilitychange'))
  await expect.element(page.getByRole('link', { name: 'example.org' })).toBeVisible()
  expect(requests.mock.calls.map(([url]) => url)).toEqual(['/api/bookmarks/session'])
})

test('waiting for Firefox explains how to sync and refreshes the library', async () => {
  nextBookmarks = { rows: [], unreadable: 0 }
  await mount('/bookmarks', { viewport: [375, 640] })
  await expect.element(page.getByRole('heading', { name: 'Waiting for Firefox' })).toBeVisible()
  await expect.element(page.getByText(/Enable Bookmarks.*Sync Now/)).toBeVisible()
  const image = document.querySelector<HTMLImageElement>('.library-empty img')!
  expect(image).toHaveAttribute('alt', '')
  expect(image).toHaveAttribute('src', '/illustrations/empty-bookmarks.svg')
  expect(image.width).toBeLessThan(140)
  expect(getComputedStyle(image).animationName).toBe('af-art-arrival')
  await page.getByRole('button', { name: 'Refresh bookmarks' }).click()
  await expect.element(page.getByText('4 folders')).toBeVisible()
})

test('a writable root offers creation, recent and search have local recovery', async () => {
  nextBookmarks = folderSnapshot('custom', 'Projects')
  const requests = await mount('/bookmarks', { viewport: [1100, 800] })
  await expect.element(page.getByRole('button', { name: 'Add bookmark' })).toBeEnabled()
  await expect.element(page.getByRole('button', { name: 'New folder' })).toBeEnabled()
  expect(document.querySelector<HTMLImageElement>('.library-empty img')!.width).toBe(168)
  await page.getByRole('button', { name: 'Recently added' }).click()
  await expect.element(page.getByText('Nothing recent yet')).toBeVisible()
  await page.getByRole('main').getByRole('button', { name: 'All bookmarks' }).click()
  expect(document.querySelector('#trail h2')?.textContent).toBe('All bookmarks')
  const search = page.getByRole('searchbox')
  await search.fill('no such title')
  expect(getComputedStyle(document.querySelector('.library-empty img')!).animationName).toBe('none')
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect.element(search).toHaveFocus()
  await expect.element(search).toHaveValue('')
  expect(requests).not.toHaveBeenCalled()
})

test('unreadable bookmarks stay incomplete through searches and recent views', async () => {
  nextBookmarks = { rows: [], unreadable: 1 }
  await mount('/bookmarks', { viewport: [1100, 720] })
  expect(document.querySelector('.root-summary')).toBeNull()
  await page.getByRole('button', { name: 'Recently added' }).click()
  await expect.element(page.getByText('Library incomplete')).toBeVisible()
  await page.getByRole('searchbox').fill('missing')
  await expect.element(page.getByText('Library incomplete')).toBeVisible()
  expect(document.querySelector('.library-empty img')).toBeNull()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect.element(page.getByText('No matching bookmarks')).toBeVisible()
})

test('a folder with unresolved children does not offer empty-folder actions', async () => {
  nextBookmarks = folderSnapshot('menu', 'Menu', ['missing'])
  await mount('/bookmarks', { viewport: [1100, 720] })
  await page.getByRole('button', { name: 'Bookmarks Menu', exact: true }).click()
  await expect.element(page.getByText('Library incomplete')).toBeVisible()
  expect(document.querySelector('.empty-actions, .hide-root')).toBeNull()
})

test.each(['missing', 'empty', 'tombstones'])('Zen setup for %s spaces can retry', async (kind) => {
  nextZen = () =>
    zenLibrary(
      kind === 'tombstones' ? new Map([['old', { id: 'old', deleted: true }]]) : new Map(),
      0,
      undefined,
      kind === 'missing',
    )
  await mount('/zen', { viewport: [375, 700] })
  const name = kind === 'missing' ? 'Zen hasn’t synced spaces yet' : 'No spaces in your latest sync'
  await expect.element(page.getByRole('heading', { name })).toBeVisible()
  expect(document.querySelector('.zen-empty img')).toHaveAttribute(
    'src',
    '/illustrations/empty-zen.svg',
  )
  expect(document.querySelector('#find')).toBeNull()
  expect(document.querySelector('.zen-empty a[href="/bookmarks"]')).toBeNull()
  await expect
    .element(page.getByText(/Settings → General → Sync Settings and turn on Spaces/))
    .toBeVisible()
  await expect.element(page.getByText(/You can also include unpinned tabs/)).toBeVisible()
  if (kind === 'missing') {
    await expect
      .element(page.getByRole('link', { name: 'connect to AT Fire Sync' }))
      .toHaveAttribute('href', '/setup')
    await expect.element(page.getByText('Then choose Sync Now.')).toBeVisible()
  } else await expect.element(page.getByText(/Create a space in Zen.*Sync Now/)).toBeVisible()
  nextZen = () => {
    throw Error('offline')
  }
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect.element(page.getByText('Couldn’t load your synced Zen tabs.')).toBeVisible()
  expect(document.querySelector('#find')).toBeNull()
  expect(document.querySelector('.zen-setup')).toBeNull()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect.element(zenFilter()).toBeVisible()
  await expect.element(saveFonts()).toBeVisible()
})

test('Lock clears Zen setup and returns to the unlock panel', async () => {
  nextZen = () => zenLibrary(new Map(), 0, [], true)
  await mount('/zen')
  await expect.element(page.getByText('Zen hasn’t synced spaces yet')).toBeVisible()
  await lockData()
  await expect.element(page.getByRole('button', { name: 'Continue' })).toBeVisible()
  expect(document.querySelector('#entry .saved')).toBeNull()
  expect(document.querySelector('#library, .zen-setup')).toBeNull()
})

test('Send to Zen shows setup for a tombstone-only snapshot and retries in the editor', async () => {
  await mount('/bookmarks', { viewport: [1100, 720] })
  await page.getByRole('searchbox').fill('Internet Archive')
  nextZen = () => zenLibrary(new Map([['old', { id: 'old', deleted: true }]]))
  await page.getByRole('button', { name: 'Actions for Internet Archive' }).click()
  await page.getByRole('button', { name: 'Send to Zen…' }).click()
  const editor = page.getByRole('dialog')
  await expect.element(editor.getByText(/Create a space in Zen/)).toBeVisible()
  expect(document.querySelector('dialog[open] img')).toBeNull()
  await editor.getByRole('button', { name: 'Try again' }).click()
  await expect.element(editor.getByRole('button', { name: 'Pin tab' })).toBeEnabled()
})

test('opening a folder from search clears the query and Back restores search focus', async () => {
  const requests = await mount('/bookmarks', { viewport: [375, 700] })
  const search = page.getByRole('searchbox')
  await search.fill('Development')
  await expect.element(page.getByRole('button', { name: 'Clear search' })).toBeVisible()
  const results = history.state
  await userEvent.keyboard('{Enter}')
  await expect.element(page.getByRole('button', { name: 'Development', exact: true })).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect.element(search).toHaveValue('')
  await poll(() => expect(document.activeElement?.id).toBe('trail'))
  expect(document.querySelector('#trail h2')).toHaveTextContent('Development')
  await expect.element(page.getByRole('navigation', { name: 'Bookmark path' })).toBeVisible()
  pop('/bookmarks', results)
  await expect.element(search).toHaveValue('Development')
  await expect.element(search).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await expect.element(search).toHaveValue('')
  expect(document.querySelectorAll('.folder-row')).toHaveLength(4)
  expect(requests).not.toHaveBeenCalled()
})

test('switching Zen spaces preserves the previous filter for Back', async () => {
  const requests = await mount('/zen', { viewport: [375, 700] })
  const filter = page.getByRole('searchbox')
  await filter.fill('Google Fonts')
  const results = history.state
  await page.getByRole('button', { name: 'Personal' }).click()
  await expect.element(filter).toHaveValue('')
  expect(history.state.view).not.toBe(results.view)
  expect(JSON.stringify(history.state)).not.toContain('Personal')
  await expect.element(page.getByRole('link', { name: /OpenStreetMap/ })).toBeVisible()
  pop('/zen', results)
  await expect.element(filter).toHaveValue('Google Fonts')
  await expect.element(filter).toHaveFocus()
  expect(document.querySelector('#space-name')).toHaveTextContent('Studio')
  await userEvent.keyboard('{Enter}')
  await expect.element(page.getByRole('link', { name: /Google Fonts/ })).toHaveFocus()
  expect(requests).not.toHaveBeenCalled()
})

test.each([375, 1100])(
  'cancel New returns to its trigger without a write at %ipx',
  async (width) => {
    const requests = await mount('/bookmarks', { viewport: [width, 700] })
    const create = page.getByRole('button', { name: 'New', exact: true })
    const entry = history.state
    await newBookmark(create)
    await page.getByRole('button', { name: 'Find a folder' }).click()
    const find = page.getByRole('dialog').getByRole('searchbox')
    await find.fill('no matching folder')
    await userEvent.keyboard('{Escape}')
    await expect.element(find).toHaveValue('')
    await userEvent.keyboard('{Escape}')
    await expect.element(create).toHaveFocus()
    await create.click()
    await page.getByRole('button', { name: 'Folder', exact: true }).click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(create).toHaveFocus()
    expect(history.state).toEqual(entry)
    expect(requests).not.toHaveBeenCalled()
  },
)

test('hiding the last empty root offers local recovery and restores focus', async () => {
  nextBookmarks = folderSnapshot('menu', 'Menu')
  const requests = await mount('/bookmarks', { viewport: [375, 700] })
  const menu = page.getByRole('button', { name: 'Bookmarks Menu', exact: true })
  expect(document.querySelector('.folder-count')?.textContent).toBe('0 items')
  await menu.click()
  await page.getByRole('button', { name: 'Hide folder in this tab' }).click()
  await expect.element(page.getByText('All folders are hidden')).toBeVisible()
  await expect.element(menu).not.toBeInTheDocument()
  await page.getByRole('button', { name: 'Show hidden folders' }).click()
  await expect.element(menu).toBeVisible()
  await poll(() => expect(document.activeElement?.id).toBe('trail'))
  expect(requests).not.toHaveBeenCalled()
})

test('empty Firefox folders explain how to restore a hidden picker entry', async () => {
  await mount('/bookmarks', { viewport: [860, 720] })
  await otherBookmarks().click()
  await page.getByRole('button', { name: 'Actions for Internet Archive' }).click()
  await page.getByRole('button', { name: 'Delete…' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.element(page.getByText(/Choose “Show hidden folders”/)).toBeVisible()
  await expect.element(page.getByRole('button', { name: 'Add bookmark' })).toBeEnabled()
  await expect.element(page.getByRole('button', { name: 'New folder' })).toBeEnabled()
  const tree = page.getByRole('dialog', { name: 'Folder tree' })
  const other = tree.getByRole('button', { name: /Other Bookmarks/ })
  await page.getByRole('button', { name: 'Hide folder in this tab' }).click()
  await expect.element(page.getByText('3 folders')).toBeVisible()
  await expect.element(page.getByText('Default folder: Other Bookmarks')).toBeVisible()
  await page.getByRole('button', { name: 'Folder tree' }).click()
  await expect.element(other).not.toBeInTheDocument()
  await tree.getByRole('button', { name: /Show hidden folders/ }).click()
  await expect.element(other).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect.element(page.getByText('4 folders')).toBeVisible()
})

test('mobile root keeps folder navigation visible and explains the destination in New', async () => {
  await mount('/bookmarks', { viewport: [375, 700] })
  const first = document.querySelector<HTMLElement>('.folder-row')!
  expect(first.getBoundingClientRect().top).toBeLessThan(235)
  expect(first.querySelector('.folder-next')!.getBoundingClientRect().width).toBeGreaterThan(0)
  const picker = page.getByRole('button', { name: 'Folder tree' })
  await expect.element(picker).toHaveAttribute('aria-haspopup', 'dialog')
  expect(document.querySelector('.browse')!.closest('nav')).toBeNull()
  expect(otherBookmarks().element().querySelector('#default-folder')).toBeVisible()
  expect(document.querySelector('#new-destination')).toHaveTextContent(
    'Default folder: Other Bookmarks',
  )
  const create = page.getByRole('button', { name: 'New', exact: true })
  await expect.element(create).toHaveAttribute('aria-describedby', 'new-destination')
  await expect.element(create).toHaveAttribute('aria-haspopup', 'dialog')
  await create.click()
  await expect
    .element(page.getByRole('dialog').getByText('Default folder: Other Bookmarks'))
    .toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect.element(create).toHaveFocus()
})

test('mobile bookmarks isolates drawer shortcuts and keeps the separate folder sheet', async () => {
  await mount('/bookmarks', { viewport: [320, 640] })
  expect(document.querySelector('#library-tabs')).toBeNull()
  expect(getComputedStyle(document.querySelector('#trail')!).scrollMarginBottom).toBe('14px')
  const slash = () =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }),
    )
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  expect(document.activeElement?.closest('dialog[open]')).toBeTruthy()
  expect(slash()).toBe(true)
  const drawer = page.getByRole('dialog', { name: 'Workspace menu' })
  await expect.element(drawer.getByRole('button', { name: 'Folder tree' })).not.toBeInTheDocument()
  await page.getByRole('button', { name: 'Close menu' }).click()
  expect(slash()).toBe(false)
  await expect.element(page.getByRole('searchbox')).toHaveFocus()
  expect(document.documentElement.scrollWidth).toBe(innerWidth)
  expect(document.querySelector('#find')!.getBoundingClientRect().width).toBeGreaterThan(240)
  await expect.element(page.getByRole('button', { name: 'Recently added' })).toBeVisible()
  await expect.element(page.getByRole('button', { name: 'All bookmarks' })).toBeVisible()
  await page.getByRole('button', { name: 'Folder tree' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Other Bookmarks/ })
    .click()
  expect(document.querySelector('#trail h2')?.textContent).toBe('Other Bookmarks')
  expect(document.querySelector('dialog[open]')).toBeNull()
})

async function emulateMedia(name: string, value: string) {
  const session = cdp()
  onTestFinished(async () => {
    await session.send('Emulation.setEmulatedMedia', { features: [] })
  })
  await session.send('Emulation.setEmulatedMedia', { features: [{ name, value }] })
}

test('reduced motion keeps the unlocked toolbar and empty illustration still', async () => {
  await emulateMedia('prefers-reduced-motion', 'reduce')
  nextBookmarks = { rows: [], unreadable: 0 }
  await mount('/bookmarks')
  for (const selector of ['#tools', '.library-empty img']) {
    expect(getComputedStyle(document.querySelector(selector)!).animationName).toBe('none')
  }
})

test.each([375, 880])(
  'folder counts and parent navigation stay readable at %ipx',
  async (width) => {
    await mount('/bookmarks', { viewport: [width, 580] })
    const counts = () =>
      Array.from(document.querySelectorAll('.folder-count'), (el) => el.textContent)
    expect(counts()).toEqual(['4 items', '1 item', '1 item', '1 item'])
    await page.getByRole('button', { name: 'Bookmarks Toolbar', exact: true }).click()
    expect(counts()).toEqual(['2 items', '1 item'])
    expect(document.querySelectorAll('#trail .crumbs > svg')).toHaveLength(0)
    await page.getByRole('button', { name: 'Development', exact: true }).click()
    expect(document.querySelectorAll('#trail .crumbs > svg')).toHaveLength(1)
    const path = page.getByRole('navigation', { name: 'Bookmark path' })
    await path.getByRole('button', { name: 'Bookmarks Toolbar', exact: true }).click()
    expect(document.querySelector('#trail h2')).toHaveTextContent('Bookmarks Toolbar')
    await path.getByRole('button', { name: 'Bookmarks', exact: true }).click()
    expect(document.querySelector('#trail h2')).toHaveTextContent('Firefox bookmarks')
  },
)

test('wide bookmark rows align with the toolbar and open from icon to count', async () => {
  await mount('/bookmarks', { viewport: [2000, 900] })
  const bounds = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
  const row = bounds('.folder-row')
  expect(row.width).toBeGreaterThan(1450)
  expect(row.left).toBeCloseTo(bounds('#find').left)
  expect(row.right).toBeCloseTo(bounds('#refresh').right)
  expect(row.right).toBeCloseTo(bounds('#new').right)
  expect(bounds('.folder-row .badge').left).toBeGreaterThan(row.left)
  const next = bounds('.folder-row .folder-next')
  const count = bounds('.folder-row small > span')
  expect(count.left).toBeGreaterThanOrEqual(bounds('.folder-row .bookmark-title').right)
  expect(next.left - count.right).toBeGreaterThanOrEqual(0)
  expect(next.left - count.right).toBeLessThan(20)
  expect(row.right - next.right).toBeLessThan(24)
  const folder = document.querySelector<HTMLButtonElement>('.folder-row button')!
  for (const x of [row.left + 5, row.left + row.width / 2, row.right - 5]) {
    expect(document.elementFromPoint(x, row.top + row.height / 2)?.closest('button')).toBe(folder)
  }
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Bookmarks Toolbar', exact: true })
    .hover()
  expect(getComputedStyle(folder).textDecorationLine).toBe('none')
  await expect.poll(() => getComputedStyle(folder).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  document.querySelector<HTMLButtonElement>('#new')!.focus()
  await userEvent.keyboard('{Tab}')
  expect(document.activeElement).toBe(folder)
  expect(getComputedStyle(folder).outlineStyle).toBe('solid')
  expect(parseFloat(getComputedStyle(folder).outlineOffset)).toBeLessThan(0)
  await userEvent.keyboard('{Enter}')
  expect(document.querySelector('#trail h2')).toHaveTextContent('Bookmarks Toolbar')
})

test('folder picker opens only roots and navigation and refresh respect closed branches', async () => {
  await mount('/bookmarks', { viewport: [1100, 800] })
  const tree = page.getByRole('dialog', { name: 'Folder tree' })
  const browse = page.getByRole('button', { name: 'Folder tree' })
  await browse.click()
  const toolbar = tree.getByRole('button', { name: 'Bookmarks Toolbar', exact: true })
  const development = tree.getByRole('button', { name: 'Expand Development' })
  const nested = tree.getByText('AT Protocol', { exact: true })
  await expect.element(toolbar).toBeVisible()
  await expect.element(development).not.toBeInTheDocument()
  await toolbar.click()
  await expect
    .element(page.getByRole('button', { name: 'Folders', exact: true }))
    .toHaveAttribute('aria-current', 'page')
  await refresh().click()
  await expect.element(refresh()).toBeEnabled()
  await browse.click()
  await expect.element(toolbar).toHaveAttribute('aria-current', 'page')
  await expect.element(development).not.toBeInTheDocument()
  await tree.getByRole('button', { name: 'Expand Bookmarks Toolbar' }).click()
  await expect.element(nested).not.toBeInTheDocument()
  await development.click()
  await expect.element(nested).toBeVisible()
})

test.each([781, 860])('desktop Firefox folder names fit the picker at %ipx', async (width) => {
  await mount('/bookmarks', { viewport: [width, 720] })
  await page.getByRole('button', { name: 'Folder tree' }).click()
  const labels = document.querySelectorAll<HTMLElement>('dialog .built-in')
  expect(labels).toHaveLength(4)
  for (const label of labels) {
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth)
    expect(label.scrollHeight).toBeLessThanOrEqual(label.clientHeight)
  }
  expect(document.documentElement.scrollWidth).toBe(innerWidth)
})

test.each(['/bookmarks', '/zen'] as const)(
  'keyboard Lock in %s returns focus to the usable recovery input',
  async (path) => {
    await mount(path, { viewport: [1024, 720] })
    await browserOptions().click()
    const lock = page.getByRole('button', { name: 'Lock Sync data', exact: true })
    ;(lock.element() as HTMLButtonElement).focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(keyInput()).toHaveFocus()
    expect(document.querySelector('#library')).toBeNull()
    await userEvent.keyboard('123')
    await expect.element(keyInput()).toHaveValue('123')
  },
)

test('keyboard users can reach account security and return to trusted Bookmarks', async () => {
  await mount('/bookmarks', { viewport: [1024, 720], remember: true })
  ;(browserOptions().element() as HTMLButtonElement).focus()
  await userEvent.keyboard('{Enter}')
  const security = page.getByRole('link', { name: 'Account settings' })
  await expect.element(security).toHaveAttribute('href', '/settings/account')
  await userEvent.keyboard('{Tab}')
  await expect.element(security).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await expect.element(browserOptions()).toHaveFocus()
  await expect.element(page.getByRole('searchbox')).toBeVisible()
})

test.each(['sign-out', 'Forget'])(
  'Back and Forward during pending %s leave the remounted panel usable after rejection',
  async (action) => {
    const requests = await mount('/bookmarks', { remember: true })
    const bookmarks = history.state
    const tabs = await openZen()
    const zen = history.state

    const response = Promise.withResolvers<Response>()
    const endpoint = action === 'Forget' ? '/api/bookmarks/session' : '/settings/logout'
    requests.mockClear().mockReturnValueOnce(response.promise)
    if (action === 'Forget') await lockData()
    else await signOut()
    expect(requests.mock.calls.map(([url]) => url)).toEqual([endpoint])
    reads.length = 0
    for (const [path, entry, title] of [
      ['/bookmarks', bookmarks, 'Bookmarks'],
      ['/zen', zen, 'Zen Spaces'],
    ] as const) {
      const previous = document.querySelector('#entry')
      pop(path, entry)
      await expect.element(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
      expect(previous?.isConnected).toBe(false)
      expect(document.querySelector('#library, #folders, #zen')).toBeNull()
    }
    expect(reads).toEqual([])
    response.resolve(new Response(null, { status: 403 }))
    const message = action === 'Forget' ? /Couldn’t verify this page/ : /Couldn’t sign out\./
    await expect.element(page.getByText(message)).toBeVisible()
    const retry = page.getByRole('button', { name: 'Try again' })
    await expect.element(retry).toBeEnabled()
    expect(document.querySelector('#library, #folders, #zen')).toBeNull()
    expect(reads).toEqual([])
    if (action === 'Forget') {
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await expect.element(page.getByRole('button', { name: 'Continue' })).toBeEnabled()
      await expect.element(retry).not.toBeInTheDocument()
      expect(reads).toEqual([])
    } else {
      await retry.click()
      await expect.element(tabs).toBeVisible()
      await expect.element(refresh()).toBeEnabled()
    }
  },
)

test('a stale sign-out hides private bookmarks immediately without deleting the saved unlock', async () => {
  const requests = await mount('/bookmarks', { viewport: [1024, 720], remember: true })
  const rejectLogout = pendingStaleLogout(requests)
  await signOut()
  await expect.element(page.getByRole('searchbox')).not.toBeInTheDocument()
  rejectLogout()
  await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn’t sign out.')
  await expect.element(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('refocusing after sign-out hides private Zen tabs and sends only the binding', async () => {
  const requests = await mount('/zen', { viewport: [390, 760] })
  await expect.element(saveFonts()).toBeVisible()
  expect(document.documentElement.scrollWidth).toBe(innerWidth)
  await saveFonts().click()
  await page.getByRole('checkbox', { name: /Close tab/ }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.element(page.getByText('Saved to Other Bookmarks. Tab closed.')).toBeVisible()
  expect(getComputedStyle(document.querySelector('#notice')!).bottom).toBe('12px')
  expect(document.querySelector('#zen')).toBeVisible()
  expect(
    document.querySelector('[aria-label="Save to Firefox bookmarks… Google Fonts"]'),
  ).toBeNull()
  requests.mockClear()
  requests.mockResolvedValue(new Response(null, { status: 403 }))
  window.dispatchEvent(new Event('focus'))
  await expect.element(page.getByText(/sign-in or Sync account changed/)).toBeVisible()
  expect(document.querySelector('#library, #folders')).toBeNull()
  const [path, init] = requests.mock.calls[0]!
  expect(path).toBe('/api/bookmarks/session')
  expect(init.headers).toEqual({ 'x-account-binding': 'original' })
  expect(init.cache).toBe('no-store')
})

test.each([
  [1100, 720],
  [375, 700],
])('sample bookmarks and Zen stay isolated at %ipx', async (width, height) => {
  const requests = await mount('/bookmarks?demo', { viewport: [width, height] })
  if (width === 375) {
    expect(document.querySelectorAll('#library-tabs button')).toHaveLength(2)
    expect(getComputedStyle(document.querySelector('#trail')!).scrollMarginBottom).toBe('80px')
    await page.getByRole('button', { name: 'Folders', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Recently added' }).click()
  }
  await page.getByRole('button', { name: 'Zen Spaces' }).click()
  await expect.element(saveFonts()).toBeVisible()
  expect(document.querySelector('.workspace, #entry')).toBeNull()
  expect(reads).toEqual([])
  expect(requests).not.toHaveBeenCalled()
  await expect.element(page.getByRole('button', { name: 'Personal' })).toBeVisible()
  await page
    .getByRole('button', { name: width === 375 ? 'Bookmarks' : 'Recently added', exact: true })
    .click()
  await expect.element(page.getByRole('searchbox', { name: 'Search all bookmarks' })).toBeVisible()
  expect(document.querySelector('.workspace')).toBeNull()
  expect(requests).not.toHaveBeenCalled()
})

test('forced colors keep the selected Zen space marked when focus moves to search', async () => {
  await emulateMedia('forced-colors', 'active')
  await mount('/zen')
  const personal = page.getByRole('button', { name: 'Personal' })
  await expect.element(personal).toBeVisible()
  const previous = document.querySelector('.zen-rail button[aria-pressed="true"]')!
  const marker = (row: Element) => getComputedStyle(row, '::before').borderInlineStartWidth
  expect(marker(previous)).toBe('4px')
  await personal.click()
  await page.getByRole('searchbox').click()
  expect(marker(previous)).toBe('0px')
  expect(marker(personal.element())).toBe('4px')
})

test('narrow Zen rows wrap long names independently of the domain and actions', async () => {
  nextZen = () =>
    zenLibrary(
      new Map<string, unknown>([
        zenSpace('work', 'Work'.repeat(40), { children: ['tab'] }),
        [
          'tab',
          {
            id: 'tab',
            kind: 'tab',
            data: { title: 'Word'.repeat(60), url: 'https://example.org/' },
          },
        ],
      ]),
    )
  await mount('/zen', { viewport: [390, 700] })
  await expect.element(page.getByRole('link', { name: /example.org/ })).toBeVisible()
  const row = document.querySelector('.zen-row')!
  const title = row.querySelector('.zen-title')!
  const line = parseFloat(getComputedStyle(title).lineHeight)
  expect(title.getBoundingClientRect().height).toBeCloseTo(2 * line, 0)
  expect(row.querySelector('small')).toHaveTextContent('example.org')
  const actions = row.querySelectorAll('button')
  expect(actions).toHaveLength(2)
  for (const action of actions) {
    expect(action.getBoundingClientRect().width).toBeGreaterThanOrEqual(44)
    expect(action.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth)
})

test.each(['/bookmarks', '/zen'] as const)(
  'clearing no matches in %s keeps the visible tablet search field ready for typing',
  async (path) => {
    makeLibraryScrollable()
    await mount(path, { viewport: [768, 900] })
    const field = page.getByRole('searchbox')
    await field.fill('no such title')
    scrollTo(0, 48)
    const name = path === '/zen' ? 'Clear filter' : 'Clear search'
    await page.getByRole('button', { name }).click()
    await expect.element(field).toHaveValue('')
    await expect.element(field).toHaveFocus()
    const { top, bottom } = field.element().getBoundingClientRect()
    expect(top).toBeGreaterThanOrEqual(0)
    expect(bottom).toBeLessThanOrEqual(innerHeight)
    expect(scrollY).toBe(48)
  },
)

test('filtering names the selected space, clears locally and restores keyboard focus', async () => {
  const requests = await mount('/zen', { viewport: [375, 700] })
  const filter = zenFilter()
  await expect.element(filter).toHaveAttribute('placeholder', 'Filter tabs in this space')
  await page.getByRole('button', { name: 'Personal' }).click()
  await filter.fill('Google Fonts')
  await expect.element(filter).toHaveAttribute('aria-describedby', 'space-name')
  expect(document.querySelector('#space-name')).toHaveTextContent('Personal')
  await expect
    .element(
      page.getByRole('heading', { name: 'Filtering tabs in Personal', exact: true, level: 2 }),
    )
    .toBeVisible()
  expect(getComputedStyle(document.querySelector('.zen-empty img')!).animationName).toBe('none')
  expect(document.querySelector('.zen-empty h3')).toHaveTextContent('No matching tabs in Personal')
  expect(document.querySelector('.zen-empty a')).toBeNull()
  await page.getByRole('button', { name: 'Clear filter' }).click()
  await expect.element(filter).toHaveValue('')
  await expect.element(filter).toHaveFocus()
  await expect.element(page.getByRole('link', { name: /OpenStreetMap/ })).toBeVisible()
  expect(requests).not.toHaveBeenCalled()
})

test('an existing empty space offers pinning and omits setup and filter recovery', async () => {
  nextZen = emptyProjects
  await mount('/zen', { viewport: [320, 640] })
  expect(document.querySelector('.zen-empty h3')).toHaveTextContent('No tabs in Projects yet')
  expect(document.querySelector('.zen-empty')?.textContent).toContain('Send to Zen…')
  await expect
    .element(page.getByRole('link', { name: 'Open bookmarks' }))
    .toHaveAttribute('href', '/bookmarks')
  await expect.element(page.getByRole('searchbox')).toBeVisible()
  expect(document.querySelector('.zen-setup, .zen-empty button')).toBeNull()
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth)
})

test('Open bookmarks in an empty demo space returns to sample bookmarks locally', async () => {
  nextZen = emptyProjects
  const requests = await mount('/bookmarks?demo', { viewport: [375, 700] })
  await page.getByRole('button', { name: 'Zen Spaces' }).click()
  await page.getByRole('button', { name: 'Open bookmarks' }).click()
  await expect.element(page.getByRole('link', { name: 'Internet Archive' })).toBeVisible()
  expect(document.querySelector('.workspace, #entry')).toBeNull()
  expect(requests).not.toHaveBeenCalled()
})

test('an empty read-only space offers sync guidance without a pin action', async () => {
  nextZen = () => zenLibrary(new Map([zenSpace('live', 'Live', { live: true })]))
  await mount('/zen')
  await expect.element(page.getByText(/Open a tab.*Sync Now/)).toBeVisible()
  expect(document.querySelector('.zen-empty :is(a,button)')).toBeNull()
})

test.each(['unreadable space', 'unreadable tab', 'missing child'])(
  'Zen suppresses empty and filter states: %s',
  async (failure) => {
    nextZen = () => {
      const children = failure === 'missing child' ? ['missing'] : []
      const records =
        failure === 'unreadable space' ? [] : [zenSpace('work', 'Projects', { children })]
      return zenLibrary(new Map(records), failure === 'missing child' ? 0 : 1)
    }
    await mount('/zen')
    await expect.element(page.getByText(/Some Zen records couldn’t be read/)).toBeVisible()
    expect(document.querySelector('.zen-empty, .zen-setup')).toBeNull()
    if (failure === 'unreadable space') {
      expect(document.querySelector('#find')).toBeNull()
      return
    }
    await page.getByRole('searchbox').fill('missing')
    expect(document.querySelector('.zen-empty, .zen-setup')).toBeNull()
  },
)

test.each([
  ['/bookmarks', 'Internet Archive', 'https://archive.org/'],
  ['/zen', 'Proton Mail', 'https://mail.proton.me/'],
] as const)('sharing from %s sends only the selected URL', async (path, title, url) => {
  await mount(path)
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  if (path === '/bookmarks') await page.getByRole('searchbox').fill(title)
  await page.getByRole('button', { name: `Actions for ${title}` }).click()
  await page.getByRole('button', { name: 'Share…' }).click()
  await expect.element(page.getByLabelText('URL to send')).toHaveValue(url)
  const logos = [...document.querySelectorAll('dialog[open] img')]
  expect(logos.map((img) => img.getAttribute('src'))).toEqual([
    '/share/bluesky.svg',
    '/share/semble.svg',
    '/share/kipclip.png',
  ])
  expect(
    new Set(
      logos.map((img) => img.getBoundingClientRect().y + img.getBoundingClientRect().height / 2),
    ).size,
  ).toBe(1)
  await expect.element(page.getByRole('button', { name: /Continue to Kipclip/ })).toBeVisible()
  expect(open).not.toHaveBeenCalled()
  await page.getByRole('button', { name: /Continue to Semble/ }).click()
  expect(open).toHaveBeenCalledWith(
    'https://semble.so/url?id=' + encodeURIComponent(url),
    '_blank',
    expect.stringContaining('noopener,noreferrer'),
  )
})

test('the tab menu saves a protected Essential without offering to close it', async () => {
  await mount('/zen')
  await page.getByRole('button', { name: 'Actions for Proton Mail' }).click()
  await page.getByRole('button', { name: 'Save to Firefox bookmarks…', exact: true }).click()
  expect(document.querySelector('dialog input[type=checkbox]')).toBeNull()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.element(page.getByText('Saved to Other Bookmarks.')).toBeVisible()
  await expect.element(page.getByRole('link', { name: /Proton Mail/ })).toBeVisible()
})
