import type {} from '@vitest/browser-playwright'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { poll } from '../../../test/support/poll'
import { cdp, page } from 'vitest/browser'
import { createApp, h, shallowRef } from 'vue'
import type { SettingsData } from '../../../shared/settings'
import Dashboard from './Dashboard.vue'
import '../../assets/css/base.css'

const access = shallowRef('none')
vi.mock('../../composables/useBrowserTrust', async (original) => ({
  ...(await original<typeof import('../../composables/useBrowserTrust')>()),
  useBrowserTrust: () => ({ trust: access, pending: shallowRef() }),
}))

const root = document.createElement('div')
let app: ReturnType<typeof createApp>
const unregistered = {
  id: 'b'.repeat(32),
  name: 'Unregistered Firefox session · bbbbbb',
  type: 'mobile',
  pending: true,
  authorized: true,
  activity: 150,
}

function show(overrides: Partial<SettingsData> = {}) {
  const account: SettingsData = {
    did: 'did:plc:test',
    binding: 'test-binding',
    name: 'test.example',
    welcome: false,
    linked: true,
    status: {},
    devices: [
      unregistered,
      { id: 'a'.repeat(32), name: 'Office', type: 'desktop', authorized: true, activity: 100 },
    ],
    ...overrides,
  }
  document.body.append(root)
  app = createApp(Dashboard, { account })
  app.mount(root)
  const add = root.querySelector('header a')
  expect(add).toBeVisible()
  expect(add).toHaveAccessibleName('Set up a new device')
  expect(add).toHaveAttribute('href', account.linked ? '/setup#add' : '/setup')
  expect(root.querySelectorAll('a[href="/setup"], a[href="/setup#add"]')).toHaveLength(1)
  expect(root.querySelector('.storage h2')).toHaveTextContent('Storage')
  expect(root.querySelector('.storage h2 a')).toHaveAttribute('href', '/settings/account#data')
  expect(root.querySelector('.storage a[href="/settings/account#reset"]')).toBeNull()
  expect(root.querySelector('.storage')?.textContent).not.toContain('Delete synced data')
  expect([...root.querySelectorAll('dt')].map((el) => el.innerText)).toEqual([
    'Storage used',
    'Synced items',
    'Data types',
  ])
}

beforeEach(() => {
  access.value = 'none'
  vi.stubGlobal('useRoute', () => ({ path: '/settings' }))
})

afterEach(() => {
  app.unmount()
  root.remove()
  root.style.removeProperty('width')
  vi.unstubAllGlobals()
})

test.each(['missing', 'uninitialized'] as const)(
  'a confirmed %s Space offers first-time setup',
  async (spaceIssue) => {
    const read = vi.fn()
    vi.stubGlobal('fetch', read)
    show({ devices: [], linked: false, welcome: true, status: { spaceIssue } })
    expect(read).not.toHaveBeenCalled()
    expect(root.innerText).toContain('signed in to the website')
    expect(root.innerText).not.toContain('Firefox connected!')
    expect(root.querySelectorAll('a[href="/setup"]')).toHaveLength(1)
    expect([...root.querySelectorAll('dd')].map((el) => el.innerText)).toEqual(['—', '—', '—'])
    expect(root.innerText).not.toContain('Storage totals are unavailable')
    const illustration = root.querySelector<HTMLImageElement>('img[alt=""]')!
    await illustration.decode()
    expect(getComputedStyle(illustration).animationDuration).toBe('0.4s')
    expect(illustration.offsetWidth).toBeGreaterThanOrEqual(80)
    expect(illustration.offsetWidth).toBeLessThanOrEqual(140)
    await expect
      .element(page.getByRole('link', { name: 'Set up a new device' }))
      .toHaveAttribute('href', '/setup')
  },
)

test('only an unambiguous retry can lead to setup for an uninitialized Space', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ spaceIssue: 'uninitialized', collections: {} }))
    .mockResolvedValueOnce(Response.json({ spaceIssue: 'uninitialized' }))
  vi.stubGlobal('fetch', read)
  show({ linked: false, devices: [], status: { spaceIssue: 'unavailable' } })
  const retry = page.getByRole('button', { name: 'Retry loading totals' })
  await expect.element(retry).toBeVisible()
  expect(root.innerText).not.toMatch(/Connect Firefox|Set up Firefox|0 B|No collections/)
  await retry.click()
  await expect.element(page.getByText('signed in to the website', { exact: false })).toBeVisible()
  expect([...root.querySelectorAll('dd')].map((el) => el.innerText)).toEqual(['—', '—', '—'])
  expect(read).toHaveBeenCalledTimes(2)
})

test('conflicting initial data cannot establish zero totals or first-time setup', () => {
  const read = vi.fn()
  vi.stubGlobal('fetch', read)
  show({ linked: false, devices: [], status: { spaceIssue: 'uninitialized', collections: {} } })
  expect(read).not.toHaveBeenCalled()
  expect(root.innerText).not.toMatch(/Connect Firefox|Set up Firefox|0 B|No collections/)
  expect(root.innerText).toContain('Retry loading totals')
})

test.each(['authorization', 'format', undefined] as const)(
  'an unverified Space (%s) offers a recovery action without setup or empty totals',
  (spaceIssue) => {
    const read = vi.fn()
    vi.stubGlobal('fetch', read)
    show({ devices: [], linked: false, status: { spaceIssue } })
    expect(read).not.toHaveBeenCalled()
    expect([...root.querySelectorAll('dd')].map((el) => el.innerText)).toEqual(['—', '—', '—'])
    expect(root.innerText).not.toMatch(
      /Set up Firefox|Connect Firefox|empty|No collections|Sync Now/,
    )
    expect(root.querySelector('img')).toBeNull()
    const action = root.querySelector('.storage .space-issue a')
    if (spaceIssue === 'authorization') {
      expect(action?.getAttribute('href')).toBe('/signin?returnTo=/settings')
      expect(action).toHaveAccessibleName('Sign in again')
    } else {
      expect(root.querySelector('button')).toHaveAccessibleName('Retry loading totals')
      if (spaceIssue === 'format') expect(root.innerText).toContain('Don’t reset Sync')
      else expect(root.innerText).toContain('Storage totals are unavailable')
    }
  },
)

test('leaving Overview cancels the mounted read', async () => {
  const account: SettingsData = {
    name: 'alice.example',
    did: 'did:plc:a',
    binding: 'session',
    linked: false,
    devices: [],
    welcome: false,
    status: { spaceIssue: 'unavailable' },
  }
  const response = Promise.withResolvers<Response>()
  const read = vi.fn((_url: string, _init: RequestInit) => response.promise)
  vi.stubGlobal('fetch', read)
  const visible = shallowRef(true)
  const view = {
    render: () => (visible.value ? h(Dashboard, { account }) : h('p', 'Left Overview')),
  }
  document.body.append(root)
  app = createApp(view)
  app.mount(root)
  expect(root.textContent).toContain('Loading totals from your Space…')
  expect(read).toHaveBeenCalledOnce()
  const signal = read.mock.calls[0][1].signal
  expect(signal?.aborted).toBe(false)
  visible.value = false
  await expect.element(page.getByText('Left Overview')).toBeVisible()
  expect(signal?.aborted).toBe(true)
  response.resolve(Response.json({ collections: {} }))
})

test('mount recovers Space totals without replacing local Firefox activity or errors', async () => {
  const response = Promise.withResolvers<Response>()
  const read = vi.fn(() => response.promise)
  vi.stubGlobal('fetch', read)
  show({ status: { spaceIssue: 'unavailable', lastSuccess: 100, lastFailure: 200, error: 'rate' } })
  await expect.element(page.getByText('Loading totals from your Space…')).toBeVisible()
  expect(read).toHaveBeenCalledOnce()
  expect(root.innerText).not.toMatch(/Connect Firefox|No collections/)
  response.resolve(
    Response.json({
      collections: { bookmarks: { count: 7, bytes: 1024, modified: 300 } },
      bytes: 1024,
      lastSuccess: 400,
    }),
  )
  await expect.element(page.getByText('1 KiB')).toBeVisible()
  expect(root.querySelector('header time')?.getAttribute('datetime')).toBe(
    new Date(100000).toISOString(),
  )
  expect(root.innerText).toContain('Last sync request failed')
  expect(root.innerText).not.toContain('Office')
  expect([...root.querySelectorAll('dd')].map((el) => el.innerText)).toEqual(['1 KiB', '7', '1'])
  expect(read).toHaveBeenCalledOnce()
})

test('a failed automatic read stops at manual retry and never guesses a new account', async () => {
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error('private provider error'))
    .mockResolvedValueOnce(Response.json({ spaceIssue: 'authorization' }))
  vi.stubGlobal('fetch', read)
  show({ linked: false, devices: [], status: { spaceIssue: 'unavailable' } })
  const retry = page.getByRole('button', { name: 'Retry loading totals' })
  await expect.element(retry).toBeVisible()
  expect(root.innerText).not.toMatch(
    /private provider error|Connect Firefox|Set up Firefox|No collections/,
  )
  expect(read).toHaveBeenCalledOnce()
  await retry.click()
  await expect
    .element(page.getByRole('link', { name: 'Sign in again' }))
    .toHaveAttribute('href', '/signin?returnTo=/settings')
  expect(read).toHaveBeenCalledTimes(2)
})

test('switching browser sessions cancels the read and ignores a late answer', async () => {
  const response = Promise.withResolvers<Response>()
  let signal: AbortSignal | undefined
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    signal = init.signal ?? undefined
    return response.promise
  })
  const account = shallowRef<SettingsData>({
    did: 'did:plc:a',
    binding: 'first',
    name: 'alice.example',
    linked: false,
    welcome: false,
    devices: [],
    status: { spaceIssue: 'unavailable' },
  })
  document.body.append(root)
  app = createApp({ render: () => h(Dashboard, { account: account.value }) })
  app.mount(root)
  account.value = { ...account.value, binding: 'second', status: { collections: {} } }
  await expect.element(page.getByText('0 B')).toBeVisible()
  expect(signal?.aborted).toBe(true)
  response.resolve(
    Response.json({ collections: { spaces: { count: 1, bytes: 42, modified: 123 } } }),
  )
  await response.promise
  await new Promise(requestAnimationFrame)
  expect(root.querySelector('a[href="/zen"]')).toBeNull()
  expect(root.innerText).toContain('0 B')
})

test.each([true, false])(
  'existing data does not imply a local grant or first sync (linked: %s)',
  (linked) => {
    show({
      devices: [],
      linked,
      welcome: true,
      status: {
        collections: { clients: { count: 5, bytes: 2048, modified: 1700000000 } },
      },
    })
    expect([...root.querySelectorAll('dd')].map((el) => el.innerText)).toEqual(['2 KiB', '5', '1'])
    expect(root.querySelectorAll('.tile')).toHaveLength(2)
    expect(root.innerText).toContain('existing recovery key')
    expect(root.querySelector('img')).toBeNull()
    expect(root.querySelector('a[href="/bookmarks"], a[href="/zen"]')).toBeNull()
    expect(root.innerText).toContain('No synced devices on this server')
    expect(root.innerText).not.toMatch(
      /first sync|Waiting for Firefox|Firefox connected|Last successful|Sync Now/,
    )
    expect(root.querySelector('header')?.innerText).toContain('Sync data last updated')
    expect(root.querySelector('time')?.dateTime).toBe(new Date(1700000000000).toISOString())
    if (!linked) expect(root.querySelector('a[href="/pair"]')).toBeNull()
  },
)

test('an unlinked empty snapshot shows verified zero totals', () => {
  const read = vi.fn()
  vi.stubGlobal('fetch', read)
  show({ devices: [], linked: false, status: { collections: {} } })
  expect(read).not.toHaveBeenCalled()
  expect([...root.querySelectorAll('dd')].map((el) => el.innerText)).toEqual(['0 B', '0', '0'])
  expect(root.innerText).toContain('empty Sync snapshot')
  expect(root.innerText).not.toMatch(/Sync Now|Waiting for Firefox|unavailable/)
})

test('waiting for Firefox gives a single refresh action after Sync Now', async () => {
  show({ devices: [{ id: 'waiting', authorized: true, name: 'Laptop' }] })
  expect(root.innerText).toContain('Waiting for Firefox')
  expect(root.innerText).toContain('Sync Now')
  await expect
    .element(page.getByRole('link', { name: 'refresh this page' }))
    .toHaveAttribute('href', '/settings')
})

test('a linked account without devices or totals does not imply a pending sync', () => {
  show({ devices: [] })
  expect(root.innerText).toContain('No synced devices on this server')
  expect(root.innerText).not.toContain('Sync Now')
  expect(root.innerText).toContain('Retry loading totals')
})

test('device activity alone does not establish an account timestamp or imply a first-sync wait', () => {
  show()
  expect(root.innerText).not.toContain('Waiting for Firefox')
  expect(root.querySelector('img')).toBeNull()
  expect(root.innerText).not.toContain('Last successful Sync request')
})

test('only registered devices with a current grant count toward the bookmark check', () => {
  show({
    welcome: true,
    status: { lastSuccess: 150 },
    devices: [
      unregistered,
      { id: 'a'.repeat(32), name: 'Office', authorized: true },
      { id: 'c'.repeat(32), name: 'Old phone', authorized: false, activity: 100 },
      { id: 'd'.repeat(32), name: 'Tablet', type: 'tablet' },
    ],
  })
  expect(root.querySelector('#overview [role=status] h2')?.textContent).toBe('Firefox connected!')
  expect(root.querySelector('#overview [role=status] a')).toBeNull()
})

test('a recent request shows relative time and a precise local timestamp', async () => {
  const lastSuccess = Math.floor(Date.now() / 1000) - 125
  show({ status: { lastSuccess } })
  await expect
    .element(page.getByText('2 minutes ago'))
    .toHaveAttribute('title', new Date(lastSuccess * 1000).toLocaleString())
})

test.each(['checking', 'forgotten', 'paused', 'unavailable'])(
  '%s keeps previews unmounted',
  (state) => {
    access.value = state
    show({ status: { collections: { tabs: { count: 2, bytes: 42, modified: 100 } } } })
    expect(root.querySelectorAll('.tile')).toHaveLength(2)
    expect(root.querySelector('.recovery-tile')).toBeVisible()
    expect(root.querySelector('.devices-tile, .tabs-tile')).toBeNull()
  },
)

test.each([
  { order: 'failure then recovery', error: undefined, failed: false },
  { order: 'success then failure', error: 'rate' as const, failed: true },
])('same-second $order shows the latest outcome', ({ error, failed }) => {
  show({ welcome: true, status: { lastSuccess: 150, lastFailure: 150, error } })
  expect(root.innerText.includes('Last sync request failed')).toBe(failed)
  expect(root.innerText.includes('Firefox connected!')).toBe(!failed)
  expect(root.querySelector('header time')?.getAttribute('datetime')).toBe(
    new Date(150000).toISOString(),
  )
})

test('a later failure preserves the last successful request', () => {
  show({
    welcome: true,
    status: { lastSuccess: 200, lastFailure: 300, error: 'rate' },
    devices: [{ id: 'one', name: 'Office', activity: 100, authorized: false }],
  })
  expect(root.innerText).toContain('Last successful Sync request')
  expect(root.querySelector('header time')?.getAttribute('datetime')).toBe(
    new Date(200000).toISOString(),
  )
  expect(root.innerText).toContain('Last sync request failed')
  expect(root.querySelector('img')).toBeNull()
  expect(root.innerText).not.toContain('Firefox connected!')
})

test('one connected device is a success and offers one next step without looping', async () => {
  show({ welcome: true, devices: [{ id: 'one', name: 'Office', authorized: true, activity: 100 }] })
  expect(root.innerText).toContain('Firefox connected!')
  expect(root.innerText).toContain('Your first sync has started.')
  expect(root.innerText).toContain('You can close this tab.')
  expect(root.querySelectorAll('a[href="/setup#add"]')).toHaveLength(1)
  await expect
    .element(page.getByRole('link', { name: 'Set up a new device' }))
    .toHaveAttribute('href', '/setup#add')
  const scene = root.querySelector('[role="status"] svg')!
  const style = getComputedStyle(scene)
  expect(style.animationDuration).toBe('0.5s')
  expect(style.animationDelay).toBe('0s')
  expect(style.animationIterationCount).toBe('1')
  await poll(() =>
    expect(scene.querySelector('use:last-child')?.getBoundingClientRect().width).toBeGreaterThan(0),
  )
})

test('reduced motion keeps the welcome scene still', async () => {
  const session = cdp()
  try {
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    })
    show({ welcome: true })
    expect(matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    expect(getComputedStyle(root.querySelector('[role="status"] svg')!).animationName).toBe('none')
  } finally {
    await session.send('Emulation.setEmulatedMedia', { features: [] })
  }
})

test('multiple connected devices offer a test bookmark alongside account details', async () => {
  show({
    welcome: true,
    devices: [
      unregistered,
      { id: 'a'.repeat(32), name: 'Laptop', authorized: true, activity: 120 },
      { id: 'c'.repeat(32), name: 'Phone', type: 'mobile', authorized: true },
    ],
    status: {
      lastSuccess: 200,
      collections: {
        history: { count: 1000, bytes: 1024, modified: 100 },
        tabs: { count: 2, bytes: 512, modified: 120 },
      },
    },
  })
  expect([...root.querySelectorAll('dd')].map((el) => el.innerText)).toEqual([
    '1.5 KiB',
    '1,002',
    '2',
  ])
  expect(root.innerText).toContain('Firefox connected!')
  expect(root.innerText).toContain('Last successful Sync request')
  await expect
    .element(page.getByRole('link', { name: 'Try a test bookmark' }))
    .toHaveAttribute('href', '/setup#check')
  await expect
    .element(page.getByRole('link', { name: 'Storage — view by collection' }))
    .toHaveAttribute('href', '/settings/account#data')
})
