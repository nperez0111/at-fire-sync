import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { poll } from '../../../test/support/poll'
import { page, userEvent } from 'vitest/browser'
import { createApp, h, nextTick, reactive } from 'vue'
import { forgetBrowser, verifyBrowserSession } from '../../../src/client/browser-access'
import { useBrowserTrust } from '../../composables/useBrowserTrust'
import Shell from './Shell.vue'
import '../../assets/css/base.css'

vi.mock('../../../src/client/browser-access', () => ({
  verifyBrowserSession: vi.fn(async () => {}),
  browserTrustState: vi.fn(
    async (_did: string, _binding: string, _keyId: string, trustBinding: string) => {
      if (trustBinding === 'blocked') return 'unavailable'
      if (trustBinding === 'paused') return 'paused'
      return trustBinding === 'current' ? 'automatic' : 'none'
    },
  ),
  forgetBrowser: vi.fn(async () => {
    throw new Error('Storage unavailable')
  }),
}))

beforeEach(async () => {
  await page.viewport(1024, 720)
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
})

const menu = () => page.getByRole('button', { name: 'Menu', exact: true })
const close = () => page.getByRole('button', { name: 'Close menu' })

function mountWorkspace(path: string, props = {}, content = () => h('h1', 'Content')) {
  const container = document.createElement('div')
  document.body.append(container)
  const route = reactive({ path, query: {} as Record<string, string> })
  const push = vi.fn(async (_href: string) => {})
  vi.stubGlobal('useRoute', () => route)
  const app = createApp(() =>
    h(
      Shell,
      {
        did: 'did:example:alice',
        status: {
          collections: {
            bookmarks: { count: 0, modified: 1, bytes: 0 },
            spaces: { count: 1, modified: 1, bytes: 1 },
          },
        },
        ...props,
      },
      {
        tools: () => h('button', 'Refresh'),
        default: content,
      },
    ),
  )
  onTestFinished(() => {
    if (container.isConnected) app.unmount()
    container.remove()
    vi.unstubAllGlobals()
  })
  Object.assign(app.config.globalProperties, { $router: { push } })
  app.mount(container)
  return {
    route,
    push,
    unmount() {
      app.unmount()
      container.remove()
    },
  }
}

// Observe the shell's decision, then stop native navigation in the test frame.
function clickLink(href: string, options: MouseEventInit = {}) {
  const link = document.querySelector<HTMLAnchorElement>(`nav a[href="${href}"]`)!
  let intercepted = false
  link.addEventListener(
    'click',
    (event) => {
      intercepted = event.defaultPrevented
      event.preventDefault()
    },
    { once: true },
  )
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...options }))
  return intercepted
}

test('only an ordinary click on the unlocked Bookmarks section opens the root locally', () => {
  const onBookmarkRoot = vi.fn()
  mountWorkspace('/bookmarks', { unlockMode: 'temporary', onBookmarkRoot })
  expect(clickLink('/bookmarks')).toBe(true)
  for (const options of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ]) {
    expect(clickLink('/bookmarks', options)).toBe(false)
  }
  expect(clickLink('/zen')).toBe(false)
  expect(onBookmarkRoot).toHaveBeenCalledOnce()
})

test.each([
  ['/settings', '/bookmarks'],
  ['/Settings/', '/zen'],
  ['/bookmarks', '/settings'],
  ['/ZEN/', '/settings'],
])('signed navigation from %s to %s loads only on ordinary activation', async (from, to) => {
  const { push } = mountWorkspace(from, { binding: 'session' })
  const link = document.querySelector<HTMLAnchorElement>(`nav a[href="${to}"]`)!
  await userEvent.hover(link)
  link.focus()
  for (const options of [
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { shiftKey: true },
    { button: 1 },
  ]) {
    expect(clickLink(to, options)).toBe(false)
  }
  expect(push).not.toHaveBeenCalled()
  expect(clickLink(to)).toBe(true)
  expect(push).toHaveBeenCalledExactlyOnceWith(to)
})

test.each(['/settings/clients', '/settings/account', '/settings/collections/history'])(
  '%s keeps document navigation even when highlighted as a workspace section',
  (path) => {
    const { push } = mountWorkspace(path, { binding: 'session' })
    for (const href of ['/settings', '/bookmarks', '/zen']) expect(clickLink(href)).toBe(false)
    expect(push).not.toHaveBeenCalled()
  },
)

test('demo and account links stay outside the loader', () => {
  const { route, push } = mountWorkspace('/bookmarks', {
    binding: 'session',
    unlockMode: 'temporary',
  })
  expect(clickLink('/settings/account')).toBe(false)
  route.query.demo = ''
  expect(clickLink('/settings')).toBe(false)
  expect(clickLink('/zen')).toBe(false)
  expect(push).not.toHaveBeenCalled()
})

test('a late rejected push cannot redirect a newer mobile navigation', async () => {
  await page.viewport(360, 800)
  const { push } = mountWorkspace('/settings', { binding: 'session' })
  const first = Promise.withResolvers<void>()
  push.mockReturnValueOnce(first.promise)
  await menu().click()
  expect(clickLink('/bookmarks', { ctrlKey: true })).toBe(false)
  await expect.element(close()).toBeVisible()
  expect(clickLink('/bookmarks')).toBe(true)
  await expect.element(menu()).toHaveFocus()
  await menu().click()
  expect(clickLink('/zen')).toBe(true)
  first.reject(new Error('Superseded'))
  await expect.element(menu()).toHaveFocus()
  expect(push.mock.calls).toEqual([['/bookmarks'], ['/zen']])
})

test('locked Bookmarks keeps full-document navigation within the library', () => {
  mountWorkspace('/bookmarks', { binding: 'session' })
  expect(clickLink('/bookmarks')).toBe(false)
  expect(clickLink('/zen')).toBe(false)
})

test('signed unlocked library switches locally and tracks the active route on mobile', async () => {
  await page.viewport(320, 568)
  const onLibraryView = vi.fn()
  const onBookmarkRoot = vi.fn()
  const { route, push } = mountWorkspace('/bookmarks', {
    binding: 'session',
    unlockMode: 'temporary',
    onLibraryView,
    onBookmarkRoot,
  })
  await menu().click()
  for (const options of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ]) {
    expect(clickLink('/zen', options)).toBe(false)
  }
  await expect.element(close()).toBeVisible()
  expect(onLibraryView).not.toHaveBeenCalled()
  expect(clickLink('/zen')).toBe(true)
  expect(onLibraryView).toHaveBeenLastCalledWith('zen')
  route.path = '/zen'
  await expect.element(menu()).toHaveFocus()
  await expect.element(page.getByRole('banner').getByText('Zen Spaces')).toBeVisible()
  await menu().click()
  await expect
    .element(page.getByRole('link', { name: 'Zen Spaces' }))
    .toHaveAttribute('aria-current', 'page')
  expect(clickLink('/bookmarks')).toBe(true)
  expect(onLibraryView).toHaveBeenLastCalledWith('bookmarks')
  expect(onBookmarkRoot).not.toHaveBeenCalled()
  route.path = '/bookmarks'
  await menu().click()
  expect(clickLink('/bookmarks')).toBe(true)
  expect(onBookmarkRoot).toHaveBeenCalledOnce()
  expect(onLibraryView).toHaveBeenCalledTimes(2)
  expect(push).not.toHaveBeenCalled()
})

test('selecting active Zen closes the drawer without reloading or switching views', async () => {
  await page.viewport(360, 800)
  const onLibraryView = vi.fn()
  const onBookmarkRoot = vi.fn()
  mountWorkspace('/zen', {
    binding: 'session',
    unlockMode: 'temporary',
    onLibraryView,
    onBookmarkRoot,
  })
  await menu().click()
  expect(clickLink('/zen', { metaKey: true })).toBe(false)
  await expect.element(close()).toBeVisible()
  expect(clickLink('/zen')).toBe(true)
  await expect.element(menu()).toHaveFocus()
  expect(onLibraryView).not.toHaveBeenCalled()
  expect(onBookmarkRoot).not.toHaveBeenCalled()
})

test('an unlocked inspector still navigates to the library by document', () => {
  mountWorkspace('/settings/collections/history', { binding: 'session', unlockMode: 'temporary' })
  expect(clickLink('/bookmarks')).toBe(false)
  expect(clickLink('/zen')).toBe(false)
})

test('the profile uses a bound handle and falls back to initials if its avatar fails', async () => {
  const fetchProfile = vi.fn(async () =>
    Response.json({ name: '@alice-smith.example', avatar: '/mark.svg' }),
  )
  vi.stubGlobal('fetch', fetchProfile)
  mountWorkspace('/settings', { binding: 'session', name: 'Your Firefox Sync' })
  const options = page.getByRole('button', { name: 'Browser options for @alice-smith.example' })
  await expect.element(options).toBeVisible()
  expect(fetchProfile).toHaveBeenCalledWith(
    '/api/workspace/profile',
    expect.objectContaining({ headers: { 'x-account-binding': 'session' } }),
  )
  const image = options.element().querySelector('img')!
  expect(image.getAttribute('src')).toBe('/mark.svg')
  image.dispatchEvent(new Event('error'))
  await expect.element(options.getByText('AS')).toBeVisible()
  await options.click()
  expect(document.body.innerText).not.toContain('did:example:alice')
  expect(document.body.innerText).not.toContain('Your Firefox Sync')
})

test('account changes clear the profile, reject stale replies and abort on leave', async () => {
  const pending = Promise.withResolvers<Response>()
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    signals.push(init.signal!)
    if (signals.length === 1) return Response.json({ name: '@first.example' })
    if (signals.length === 2) return pending.promise
    return Response.json({ name: '@last.example' })
  })
  const props = reactive({ binding: 'first', did: 'did:example:first' })
  const { unmount } = mountWorkspace('/settings', props)
  await expect.element(page.getByText('@first.example')).toBeVisible()
  props.did = 'did:example:second'
  await nextTick()
  expect(document.body.innerText).not.toContain('@first.example')
  props.binding = 'third'
  await expect.element(page.getByText('@last.example')).toBeVisible()
  expect(signals[1]?.aborted).toBe(true)
  pending.resolve(Response.json({ name: '@stale.example' }))
  await new Promise(requestAnimationFrame)
  await expect.element(page.getByText('@last.example')).toBeVisible()
  unmount()
  expect(signals[2]?.aborted).toBe(true)
})

test('a failed profile lookup keeps an existing handle without adding a second @', async () => {
  mountWorkspace('/settings', { binding: 'session', name: '@alice.example' })
  await expect
    .element(page.getByRole('button', { name: 'Browser options for @alice.example' }))
    .toBeVisible()
})

test('a profile without a handle or local avatar keeps the neutral fallback', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ avatar: '//example.org/image' }))
  mountWorkspace('/settings', { binding: 'session', name: 'did:example:alice' })
  await new Promise(requestAnimationFrame)
  const options = page.getByRole('button', { name: 'Browser options', exact: true })
  await expect.element(options.getByText('Profile')).toBeVisible()
  expect(options.element().querySelector('img')).toBeNull()
})

test('workspace links follow collection presence even when locked', async () => {
  const props = reactive({ status: { collections: {} as Record<string, object> } })
  mountWorkspace('/settings', props)
  const destinations = () =>
    Array.from(document.querySelectorAll('nav > a'), (a) => a.getAttribute('href'))
  expect(destinations()).toEqual(['/settings', '/settings/account'])
  props.status.collections = { bookmarks: { count: 0 }, passwords: { count: 1 } }
  await nextTick()
  expect(destinations()).toEqual(['/settings', '/bookmarks', '/passwords', '/settings/account'])
  props.status.collections = { clients: { count: 4 } }
  await nextTick()
  expect(destinations()).toEqual(['/settings', '/devices', '/settings/account'])
  props.status.collections = { spaces: { count: 1 } }
  await nextTick()
  expect(destinations()).toEqual(['/settings', '/zen', '/settings/account'])
  props.status.collections = { history: { count: 2 } }
  await nextTick()
  expect(destinations()).toEqual(['/settings', '/history', '/settings/account'])
})

test('direct library navigation drops the previous session’s links on a binding change', async () => {
  const props = reactive({ binding: 'first', status: undefined })
  const next = Promise.withResolvers<Response>()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url !== '/api/workspace/summary') return new Response(null, { status: 404 })
    return new Headers(init?.headers).get('x-account-binding') === 'first'
      ? Response.json({ collections: { bookmarks: { count: 1 } } })
      : next.promise
  })
  mountWorkspace('/bookmarks', props)
  await expect.element(page.getByRole('link', { name: 'Bookmarks' })).toBeVisible()
  props.binding = 'second'
  await nextTick()
  expect(document.querySelector('nav > a[href="/bookmarks"]')).toBeNull()
  next.resolve(Response.json({ collections: { spaces: { count: 1 } } }))
  await expect.element(page.getByRole('link', { name: 'Zen Spaces' })).toBeVisible()
})

test('locked inspector keeps every section navigable and selects Account', async () => {
  mountWorkspace('/settings/collections/history')
  await expect.element(page.getByText('Web view locked')).not.toBeInTheDocument()
  await expect
    .element(page.getByRole('link', { name: 'Account' }))
    .toHaveAttribute('aria-current', 'location')
  for (const href of ['/settings', '/settings/account', '/bookmarks', '/zen']) {
    expect(document.querySelector(`nav a[href="${href}"]`)).toBeVisible()
  }
  await page.getByRole('button', { name: /Browser options/ }).click()
  await expect.element(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible()
  await expect
    .element(page.getByRole('link', { name: 'Account settings' }))
    .toHaveAttribute('href', '/settings/account')
  expect(document.body.innerText).not.toContain('did:example:alice')
  await expect.element(page.getByRole('button', { name: 'Sign out of this browser' })).toBeVisible()
})

test('bookmarks keeps a single navigation tree when switching layouts', async () => {
  mountWorkspace('/bookmarks', { binding: 'binding', trustBinding: 'paused' })
  await expect.element(page.getByRole('link', { name: 'Bookmarks' })).toBeVisible()
  await page.viewport(781, 640)
  expect(document.documentElement.scrollWidth).toBe(window.innerWidth)
  expect(document.querySelector('main')!.getBoundingClientRect().width).toBeGreaterThan(540)
  await page.viewport(320, 640)
  await expect.element(menu()).toHaveAttribute('aria-expanded', 'false')
  await expect.element(page.getByRole('button', { name: 'Refresh' })).toBeVisible()
  await expect.element(page.getByRole('heading', { name: 'Content' })).toBeVisible()
  await expect.element(page.getByRole('banner').getByText('Bookmarks')).toBeVisible()
  await menu().click()
  await expect.element(page.getByRole('link', { name: 'Bookmarks' })).toBeVisible()
  const nav = document.querySelectorAll('nav')
  expect(nav).toHaveLength(1)
  expect(nav[0]!.querySelector('a[aria-current]')).toHaveTextContent('Bookmarks')
  expect(
    Array.from(nav[0]!.querySelectorAll('a, button'), (el) => el.textContent?.trim()).slice(0, 4),
  ).toEqual(['Overview', 'Bookmarks', 'Zen Spaces', 'Account'])
  for (const link of nav[0]!.querySelectorAll('a, button')) {
    expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  }
  expect(document.documentElement.scrollWidth).toBe(window.innerWidth)
  await page.getByRole('button', { name: /Browser options/ }).click()
  await page.viewport(900, 600)
  await expect.element(menu()).not.toBeInTheDocument()
  await expect.element(page.getByRole('link', { name: 'Bookmarks' })).toBeVisible()
  await expect.element(page.getByRole('button', { name: /Browser options/ })).toHaveFocus()
  expect(document.querySelector(':popover-open, :modal')).toBeNull()
  expect(getComputedStyle(document.documentElement).overflow).not.toBe('hidden')
  await page.viewport(320, 640)
  await expect.element(menu()).toHaveAttribute('aria-expanded', 'false')
  await expect.element(menu()).toHaveFocus()
})

test.each([
  [2000, 628],
  [1280, 900],
])('desktop destinations stay in place across routes at %i×%i', async (width, height) => {
  await page.viewport(width, height)
  const { route } = mountWorkspace('/settings', { unlockMode: 'temporary' })
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('nav > a'))
  const positions = links.map((link) => link.getBoundingClientRect().top)
  route.path = '/bookmarks'
  await nextTick()
  expect(links.map((link) => link.getBoundingClientRect().top)).toEqual(positions)
  expect(links.map((link) => link.getBoundingClientRect().top)).toEqual(positions)
  for (const link of links) {
    const rect = link.getBoundingClientRect()
    expect(link.contains(document.elementFromPoint(rect.left + 10, rect.top + 10))).toBe(true)
    expect(link.contains(document.elementFromPoint(rect.left + 10, rect.bottom - 10))).toBe(true)
  }
})

test('all seven destinations fit above the profile on a short desktop', async () => {
  await page.viewport(1421, 420)
  const row = { count: 1, modified: 1, bytes: 1 }
  mountWorkspace('/settings', {
    status: {
      collections: { bookmarks: row, spaces: row, history: row, passwords: row, clients: row },
    },
  })
  const links = document.querySelectorAll('nav > a')
  expect(links).toHaveLength(7)
  const profile = document.querySelector('.identity')!.getBoundingClientRect()
  expect(profile.bottom).toBeLessThanOrEqual(innerHeight)
  for (const link of links) {
    const rect = link.getBoundingClientRect()
    expect(rect.height).toBeGreaterThanOrEqual(44)
    expect(rect.bottom).toBeLessThan(profile.top)
    expect(link.contains(document.elementFromPoint(rect.left + 10, rect.bottom - 1))).toBe(true)
  }
})

test('a 200% zoom equivalent viewport keeps primary and account controls reachable', async () => {
  await page.viewport(1000, 314)
  mountWorkspace('/bookmarks', { unlockMode: 'temporary' })
  const lock = page.getByRole('button', { name: /Browser options/ })
  ;(lock.element() as HTMLElement).focus()
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  for (const target of [
    page.getByRole('link', { name: 'Account', exact: true }),
    page.getByRole('button', { name: /Browser options/ }),
  ]) {
    await expect.element(target).toHaveFocus()
    const rect = target.element().getBoundingClientRect()
    expect(rect.top).toBeGreaterThanOrEqual(0)
    expect(rect.bottom).toBeLessThanOrEqual(innerHeight)
    await userEvent.keyboard('{Tab}')
  }
})

test('resizing restores navigation focus without moving focus out of the page', async () => {
  mountWorkspace('/bookmarks')
  const active = page.getByRole('link', { name: 'Bookmarks' })
  const refresh = page.getByRole('button', { name: 'Refresh' })
  ;(page.getByRole('link', { name: 'Account' }).element() as HTMLElement).focus()
  await page.viewport(320, 640)
  await expect.element(menu()).toHaveFocus()
  await page.viewport(900, 640)
  await expect.element(active).toHaveFocus()
  ;(page.getByRole('link', { name: 'Bookmarks' }).element() as HTMLElement).focus()
  await page.viewport(320, 640)
  await expect.element(menu()).toHaveFocus()
  await menu().click()
  await page.viewport(900, 640)
  await expect.element(active).toHaveFocus()
  await refresh.click()
  await page.viewport(320, 640)
  await expect.element(menu()).toBeVisible()
  await expect.element(refresh).toHaveFocus()
  await page.viewport(900, 640)
  await expect.element(active).toBeVisible()
  await expect.element(refresh).toHaveFocus()
})

test('Tab stays inside browser options until Escape returns to the drawer', async () => {
  await page.viewport(320, 480)
  mountWorkspace('/settings')
  await menu().click()
  const options = page.getByRole('button', { name: /Browser options/ })
  const manage = page.getByRole('link', { name: 'Account settings' })
  const signOut = page.getByRole('button', { name: 'Sign out of this browser' })
  await options.click()
  await userEvent.keyboard('{Tab}')
  await expect.element(manage).toHaveFocus()
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  await expect.element(signOut).toHaveFocus()
  await userEvent.keyboard('{Tab}')
  await expect.element(manage).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await expect.element(options).toHaveFocus()
  await userEvent.keyboard('{Tab}')
  await expect.element(close()).toHaveFocus()
})

test('mobile workspace links close the menu only for same-tab navigation', async () => {
  await page.viewport(320, 568)
  const onBookmarkRoot = vi.fn()
  const { push } = mountWorkspace(
    '/bookmarks',
    { binding: 'session', unlockMode: 'temporary', onBookmarkRoot },
    () => h('h1', { id: 'trail', tabindex: -1 }, 'Selected folder'),
  )
  await menu().click()
  expect(clickLink('/bookmarks', { ctrlKey: true })).toBe(false)
  await expect.element(close()).toBeVisible()
  await page.getByRole('link', { name: 'Bookmarks' }).click()
  expect(onBookmarkRoot).toHaveBeenCalledOnce()
  await expect.element(menu()).toHaveFocus()
  await menu().click()
  expect(clickLink('/settings')).toBe(true)
  expect(push).toHaveBeenCalledExactlyOnceWith('/settings')
  await expect.element(menu()).toHaveFocus()
})

test('mobile lock lives in the account menu', async () => {
  await page.viewport(320, 568)
  mountWorkspace('/zen', { binding: 'session', trustBinding: 'current', unlockMode: 'trusted' })
  const controls = page.getByRole('button', { name: /^(Pause|Lock)\b/ })
  await expect.element(menu()).toBeVisible()
  await expect.element(controls).not.toBeInTheDocument()
  expect(document.documentElement.scrollWidth).toBe(innerWidth)
  await menu().click()
  await expect.element(controls).not.toBeInTheDocument()
  await page.getByRole('button', { name: /Browser options/ }).click()
  await expect.element(controls).toBeVisible()
  await expect.element(page.getByRole('button', { name: 'Sign out of this browser' })).toBeVisible()
})

test('temporary Lock remains available once on mobile and closes the drawer', async () => {
  await page.viewport(320, 568)
  mountWorkspace('/zen', { binding: 'session', unlockMode: 'temporary' })
  await menu().click()
  await page.getByRole('button', { name: /Browser options/ }).click()
  await page.getByRole('button', { name: 'Lock Sync data' }).click()
  await expect.element(menu()).toHaveFocus()
  await expect.element(page.getByText('Sync data locked')).toBeVisible()
})

test.each(['light', 'dark'])(
  'the %s drawer keeps Close visible during keyboard navigation',
  async (theme) => {
    await page.viewport(360, 800)
    mountWorkspace('/bookmarks', { unlockMode: 'temporary' })
    const root = document.documentElement
    const previous = root.dataset.theme
    onTestFinished(() => {
      if (previous) root.dataset.theme = previous
      else delete root.dataset.theme
    })
    root.dataset.theme = theme
    await menu().click()
    const button = close().element()
    const { top, bottom } = button.getBoundingClientRect()
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
    const options = page.getByRole('button', { name: /Browser options/ })
    await expect.element(options).toHaveFocus()
    expect(options.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight)
    const current = button.getBoundingClientRect()
    expect(current.top).toBe(top)
    expect(
      button.contains(
        document.elementFromPoint(current.left + current.width / 2, top + current.height / 2),
      ),
    ).toBe(true)
    await userEvent.keyboard('{Tab}{Tab}{Tab}')
    const overview = page.getByRole('link', { name: 'Overview' })
    await expect.element(overview).toHaveFocus()
    expect(overview.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(bottom)
    await close().click()
    await expect.element(menu()).toHaveFocus()
  },
)

test.each([
  ['/settings', 'Overview', 'Overview', 'page'],
  ['/settings/account', 'Account', 'Account', 'page'],
  ['/settings/clients', 'Device access', 'Account', 'location'],
  ['/settings/collections/history', 'Collection inspector', 'Account', 'location'],
])('%s keeps the same current section across layouts', async (path, title, section, current) => {
  mountWorkspace(path)
  function checkSection() {
    const links = document.querySelectorAll('nav > a[aria-current]')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveTextContent(section)
    expect(links[0]).toHaveAttribute('aria-current', current)
  }
  checkSection()
  await page.viewport(320, 300)
  await expect.element(page.getByRole('banner').getByText(title)).toBeVisible()
  await menu().click()
  await expect.element(close()).toHaveFocus()
  checkSection()
  await close().click()
  await expect.element(menu()).toHaveFocus()
})

test('a short mobile menu contains keyboard focus and releases scrolling on dismissal', async () => {
  await page.viewport(320, 300)
  mountWorkspace('/settings/collections/history')
  await expect.element(page.getByRole('banner').getByText('Collection inspector')).toBeVisible()
  ;(menu().element() as HTMLButtonElement).focus()
  await userEvent.keyboard('{Enter}')
  await expect.element(close()).toHaveFocus()
  expect(getComputedStyle(document.documentElement).overflow).toBe('hidden')
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  const options = page.getByRole('button', { name: /Browser options/ })
  await expect.element(options).toHaveFocus()
  expect(options.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight)
  expect(close().element().getBoundingClientRect().top).toBeGreaterThan(0)
  await userEvent.keyboard('{Tab}')
  await expect.element(close()).toHaveFocus()
  await options.click()
  await userEvent.keyboard('{Escape}')
  await expect.element(close()).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect.element(menu()).toHaveFocus()
  expect(getComputedStyle(document.documentElement).overflow).not.toBe('hidden')
  await menu().click()
  await close().click()
  await expect.element(menu()).toHaveFocus()
  await menu().click()
  const backdrop = document.elementFromPoint(innerWidth - 4, 120) as HTMLElement
  backdrop.click()
  await expect.element(menu()).toHaveFocus()
})

for (const trustBinding of ['other', 'paused']) {
  test(`Overview keeps the ${trustBinding} profile compact on a narrow phone`, async () => {
    await page.viewport(320, 568)
    mountWorkspace('/settings', { binding: 'session', trustBinding }, () =>
      h('h1', 'Firefox connected!'),
    )
    await menu().click()
    expect(document.body.innerText).not.toContain('Web view locked')
    await expect.element(page.getByRole('link', { name: 'AT Fire Sync' })).toBeVisible()
    expect(document.documentElement.scrollWidth).toBe(window.innerWidth)
    await page.getByRole('button', { name: /Browser options/ }).click()
    await expect.element(page.getByRole('status')).not.toBeInTheDocument()
    expect(document.querySelector(':popover-open')!.scrollWidth).toBeLessThanOrEqual(
      document.querySelector(':popover-open')!.clientWidth,
    )
  })
}

test('saved access can be locked from Overview', async () => {
  mountWorkspace('/settings', { binding: 'session', trustBinding: 'current' })
  await page.getByRole('button', { name: /Browser options/ }).click()
  await expect.element(page.getByRole('button', { name: 'Lock Sync data' })).toBeVisible()
})

for (const path of ['/settings', '/bookmarks', '/zen', '/settings/collections/history']) {
  test(`${path} offers sign-out in browser options`, async () => {
    mountWorkspace(path, { binding: 'session' })
    await page.getByRole('button', { name: /Browser options/ }).click()
    await expect
      .element(page.getByRole('button', { name: 'Sign out of this browser' }))
      .toBeEnabled()
    await expect.element(page.getByText(/Sign-out is loading/)).not.toBeInTheDocument()
  })
}

test.each(['verification', 'storage'] as const)(
  'Back and Forward during Forget %s keep the incoming workspace locked and offer retry',
  async (phase) => {
    const account = {
      did: 'did:example:alice',
      binding: crypto.randomUUID(),
      trustBinding: 'current',
    }
    const pending = Promise.withResolvers<void>()
    const verify = vi.mocked(verifyBrowserSession)
    const remove = vi.mocked(forgetBrowser)
    verify.mockClear()
    remove.mockClear()
    if (phase === 'verification') verify.mockReturnValueOnce(pending.promise)
    else remove.mockReturnValueOnce(pending.promise)
    const origin = {
      setup() {
        const browser = useBrowserTrust(() => account)
        return () => h('button', { onClick: browser.forget }, 'Forget now')
      },
    }
    const first = mountWorkspace('/settings', account, () => h(origin))
    await page.getByRole('button', { name: 'Forget now' }).click()
    if (phase === 'storage') await poll(() => expect(remove).toHaveBeenCalledOnce())
    first.unmount()
    const content = vi.fn(() => h('p', 'Unlock controls'))
    const back = mountWorkspace('/bookmarks', account, content)
    await expect.element(page.getByText('Locking Sync data…')).toBeVisible()
    expect(verify.mock.calls[0]![1].aborted).toBe(false)
    back.unmount()
    mountWorkspace('/zen', account, content)
    window.dispatchEvent(new Event('focus'))
    expect(content).not.toHaveBeenCalled()
    pending.reject(Error('offline'))
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(document.body.innerText).not.toContain('Sync data locked')
    expect(page.getByRole('alert').element().textContent).toContain(
      'The saved key may still be available.',
    )
    expect(content).not.toHaveBeenCalled()
    remove.mockResolvedValueOnce(undefined)
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect.element(page.getByText('Unlock controls')).toBeVisible()
    await expect.element(page.getByText('Sync data locked')).toBeVisible()
    expect(verify).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledTimes(phase === 'storage' ? 2 : 1)
  },
)

test('a sign-out rejection between Shells leaves the new route closed with a working retry', async () => {
  const account = { binding: crypto.randomUUID(), trustBinding: 'current' }
  const response = Promise.withResolvers<Response>()
  const post = vi
    .fn(async () => new Response(null, { status: 503 }))
    .mockReturnValueOnce(response.promise)
  vi.stubGlobal('fetch', (path: string) =>
    path === '/settings/logout' ? post() : Promise.resolve(Response.json({})),
  )
  const first = mountWorkspace('/bookmarks', account)
  await page.getByRole('button', { name: /Browser options/ }).click()
  await page.getByRole('button', { name: 'Sign out of this browser' }).click()
  first.unmount()
  const content = vi.fn(() => h('p', 'Automatic panel'))
  const back = mountWorkspace('/settings', account, content)
  await expect.element(page.getByText('Signing out…')).toBeVisible()
  back.unmount()
  response.resolve(new Response(null, { status: 403 }))
  await new Promise(requestAnimationFrame)
  mountWorkspace('/zen', account, content)
  await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn’t sign out.')
  await page.getByRole('button', { name: 'Retry' }).click()
  await poll(() => expect(post).toHaveBeenCalledTimes(2))
  expect(content).not.toHaveBeenCalled()
  await page.getByRole('button', { name: 'Continue signed in' }).click()
  await expect.element(page.getByText('Automatic panel')).toBeVisible()
})

test('a sign-out error leaves the mobile unlock controls usable without dismissal', async () => {
  await page.viewport(320, 568)
  vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
  mountWorkspace('/bookmarks', { binding: 'session' }, () =>
    h('section', { style: { paddingTop: '320px', minHeight: '900px' } }, [
      h('label', ['Recovery key', h('input', { type: 'password' })]),
    ]),
  )
  await menu().click()
  await page.getByRole('button', { name: /Browser options/ }).click()
  await page.getByRole('button', { name: 'Sign out of this browser' }).click()
  await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn’t sign out.')
  for (const name of ['Retry', 'Dismiss']) {
    const button = page.getByRole('button', { name }).element().getBoundingClientRect()
    expect(button.top).toBeGreaterThan(0)
    expect(button.bottom).toBeLessThanOrEqual(innerHeight)
  }
  await close().click()
  const input = page.getByLabelText('Recovery key')
  await input.fill('fixture')
  await expect.element(input).toHaveValue('fixture')
  await menu().click()
  await expect.element(page.getByRole('alert')).toBeInTheDocument()
  expect(document.documentElement.scrollWidth).toBe(window.innerWidth)
})

test('a stale sign-out never forgets the successor session’s saved access, including on retry', async () => {
  vi.mocked(forgetBrowser).mockClear()
  await page.viewport(1024, 640)
  const post = vi.fn(
    async (_url: string, _options: RequestInit) =>
      new Response(null, {
        status: 403,
        headers: { 'X-AT-Sync-Error': 'stale_session' },
      }),
  )
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    path === '/api/workspace/profile' ? Promise.resolve(Response.json({})) : post(path, init),
  )
  mountWorkspace('/bookmarks', { binding: 'binding', continuityBinding: 'original' })
  document.querySelector('main')!.style.height = '3000px'
  window.scrollTo(0, 1700)
  await page.getByRole('button', { name: /Browser options/ }).click()
  const form = document.querySelector<HTMLFormElement>('form[action="/settings/logout"]')!
  expect(new FormData(form).get('binding')).toBe('binding')
  await page.getByRole('button', { name: 'Sign out of this browser' }).click()
  await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn’t sign out.')
  expect(window.scrollY).toBeGreaterThan(1000)
  const alert = document.querySelector('[role=alert]')!.getBoundingClientRect()
  expect(alert.top).toBeGreaterThan(0)
  expect(alert.bottom).toBeLessThan(window.innerHeight)
  expect(alert.right).toBeLessThanOrEqual(
    document.querySelector('main')!.getBoundingClientRect().left,
  )
  expect(form).not.toBeVisible()
  expect(forgetBrowser).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledWith('/settings/logout', expect.objectContaining({ method: 'POST' }))
  expect(post.mock.calls[0]![1].body?.toString()).toBe('binding=binding')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn’t sign out.')
  expect(post).toHaveBeenCalledTimes(2)
  expect(forgetBrowser).not.toHaveBeenCalled()
  expect(post.mock.calls[1]![1].body?.toString()).toBe('binding=binding')
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
})
