import { expect, onTestFinished, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { poll } from '../../../test/support/poll'
import { createApp, h } from 'vue'
import { workspaceIdentity, type SettingsData } from '../../../shared/settings'
import { forgetBrowser } from '../../../src/client/browser-access'
import { derive } from '../../../src/client/keys.js'
import { trust } from '../../../src/client/library-trust'
import { openDevices } from '../../../src/client/devices'
import { openCollectionReader } from '../../../src/client/collections/reader'
import { deviceAnchor } from '../../../src/client/device-identity'
import DeviceBrowser from '../devices/Browser.vue'
import Shell from '../workspace/Shell.vue'
import Dashboard from './Dashboard.vue'
import '../../assets/css/base.css'

vi.mock('../../../src/client/devices', async (original) => ({
  ...(await original<typeof import('../../../src/client/devices')>()),
  openDevices: vi.fn(),
}))
vi.mock('../../../src/client/collections/reader', async (original) => ({
  ...(await original<typeof import('../../../src/client/collections/reader')>()),
  openCollectionReader: vi.fn(),
}))

const pages = [
  ['Hiking the West Highland Way', 'walk.example'],
  [
    'A complete guide to overnight trains in Europe: routes, sleeper cabins and booking tickets',
    'rail.example',
  ],
  ['Roasted tomato soup with basil', 'kitchen.example'],
  ['Photography club • Autumn exhibition', 'gallery.example'],
  ['Edinburgh weekend forecast', 'weather.example'],
  ['City library — new arrivals', 'books.example'],
  ['A field guide to garden birds', 'wildlife.example'],
  ['Museum opening hours', 'museum.example'],
  ['Cycle routes around Loch Lomond', 'cycle.example'],
  ['Night sky calendar', 'astronomy.example'],
]

async function mountOverview(linked = true, saved = true, longList = false) {
  const theme = document.documentElement.dataset.theme
  onTestFinished(() => {
    if (theme) document.documentElement.dataset.theme = theme
    else delete document.documentElement.dataset.theme
  })
  const key = '1700000000000-' + 'A'.repeat(86)
  const { kid } = await derive(key.match(/^(\d+)-(.+)$/))
  const row = { count: 6, bytes: 2048, modified: Math.floor(Date.now() / 1000) - 183 }
  const account: SettingsData = {
    did: `did:plc:${crypto.randomUUID()}`,
    name: 'test.example',
    binding: 'session',
    trustBinding: 'link',
    keyId: kid,
    linked,
    welcome: false,
    devices: linked
      ? [
          {
            id: 'one',
            name: 'Office laptop',
            type: 'desktop',
            authorized: true,
            activity: row.modified,
          },
          { id: 'two', name: 'Phone', type: 'mobile', authorized: true, activity: row.modified },
        ]
      : [],
    status: {
      lastSuccess: linked ? row.modified : undefined,
      collections: {
        bookmarks: { ...row, count: 1523, bytes: 1550000 },
        forms: row,
        crypto: row,
        addons: row,
        meta: row,
        addresses: row,
        spaces: row,
        passwords: row,
        history: { ...row, count: 14362, bytes: 7182292 },
        tabs: { ...row, count: 2 },
        clients: row,
        prefs: { ...row, modified: row.modified + 1 },
      },
    },
  }
  const route = { path: '/settings', query: {} }
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('useRouter', () => ({ currentRoute: { value: route } }))
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/passkey/load') return Response.json({ did: account.did, entries: [] })
    return new Response(null, { status: path === '/api/bookmarks/session' ? 204 : 403 })
  })
  const devices = Array.from({ length: longList ? 16 : row.count }, (_, i) => ({
    id: String(i),
    name:
      [
        'Home laptop',
        'Phone',
        'Office workstation',
        'Tablet',
        'Living room media computer with an exceptionally long device name',
        'Travel laptop',
      ][i] ?? `Device ${i}`,
    type: ['Desktop', 'Phone', 'Desktop', 'Tablet'][i] ?? 'Desktop',
    modified: i === 5 ? 0 : row.modified - i * i * 3240,
    browser: 'Firefox',
    version: '',
    os: '',
  }))
  // The tabs and devices unlock independently. Exercise tabs arriving first.
  const deviceLoad = saved && longList ? Promise.withResolvers<void>() : undefined
  vi.mocked(openDevices).mockImplementation(async () => {
    await deviceLoad?.promise
    return {
      devices,
      skipped: 0,
      tabsUnavailable: false,
      rename: vi.fn(),
      remove: vi.fn(),
    }
  })
  const records = devices.slice(0, 2).map(({ id, name, modified }, index) => ({
    id,
    modified,
    value: {
      id,
      clientName: name,
      tabs: [
        ...pages.slice(index * 7, index * 7 + 7).map(([title, host], i) => ({
          title,
          urlHistory: [`https://${host}/`],
          lastUsed: modified - i * 60,
        })),
        ...['javascript:void(0)', 'file:///local', 'https://user@unsafe.example/'].map((url) => ({
          title: 'Blocked page',
          urlHistory: [url, 'https://previous.example/'],
          lastUsed: modified + 1,
        })),
      ],
    },
  }))
  if (longList) {
    const first = records[0].value.tabs
    for (let i = 0; i < 54; i++) {
      first.push({ title: `Reading ${i}`, urlHistory: [`https://books.example/${i}`], lastUsed: i })
    }
    for (let i = 2; i < 7; i++) {
      const id = String(i)
      const tabs = [{ title: 'Calendar', urlHistory: ['https://calendar.example/'], lastUsed: 1 }]
      records.push({ id, modified: 1, value: { id, clientName: `Browser ${i}`, tabs } })
    }
  }
  vi.mocked(openCollectionReader).mockResolvedValue({
    page: async (cursor) =>
      cursor ? { records: [] } : { records, next: longList ? 'next' : undefined },
  })

  const root = document.createElement('div')
  const app = createApp(() =>
    h(
      Shell,
      { ...workspaceIdentity(account), status: account.status },
      { default: () => h(Dashboard, { account }) },
    ),
  )
  onTestFinished(async () => {
    if (root.isConnected) app.unmount()
    root.remove()
    vi.unstubAllGlobals()
    await forgetBrowser(account.did)
  })
  if (saved) await trust(account, key, undefined, new AbortController().signal)
  document.body.append(root)
  app.mount(root)
  await document.fonts.ready
  if (deviceLoad) {
    await expect.element(page.getByText('55 left')).toBeVisible()
    deviceLoad.resolve()
    await expect
      .element(page.getByRole('button', { name: 'Show more devices (10 left)' }))
      .toBeVisible()
  } else if (saved) await previews(root)
  else await expect.element(page.getByRole('button', { name: 'Enter recovery key' })).toBeVisible()
  document.documentElement.dataset.theme = 'dark'
  return { root, account, key, devices }
}

async function previews(root: HTMLElement) {
  await expect.element(page.getByText('Travel laptop')).toBeVisible()
  await expect.element(page.getByText(pages[0][0])).toBeVisible()
  expect(root.querySelectorAll('.tabs-tile li a')).toHaveLength(6)
  expect(root.querySelectorAll('.devices-tile li a')).toHaveLength(6)
  expect(root.innerText).not.toContain('Blocked page')
  expect(root.innerText).toContain('Update time unavailable')
  expect(root.querySelectorAll('.panels #entry, .panels #backup')).toHaveLength(0)
  expect(root.querySelectorAll('#overview a[href^="/setup"]')).toHaveLength(1)
  const tile = root.querySelector<HTMLElement>('.devices-tile')!
  expect(tile.querySelectorAll('a[href="/devices"]')).toHaveLength(1)
  expect(tile.querySelector('h2 a[href="/devices"]')).toHaveAccessibleName('Devices — show all')
  expect(tile.innerText).not.toContain('View all')
  expect(tile.querySelector('a[href="/pair"]')).toHaveAccessibleName('Pair via QR')
  expect(root.querySelector('#overview header a[href^="/setup"]')).toHaveAccessibleName(
    'Set up a new device',
  )
}

async function checkDeviceActions(root: HTMLElement) {
  const tile = root.querySelector<HTMLElement>('.devices-tile')!
  const heading = tile.querySelector<HTMLAnchorElement>('a[href="/devices"]')!
  const pair = tile.querySelector<HTMLAnchorElement>('a[href="/pair"]')!
  const setup = root.querySelector<HTMLAnchorElement>('#overview header a[href^="/setup"]')!
  const list = tile.querySelector('ul')!
  const links = [...list.querySelectorAll('a')]
  const bounds = tile.getBoundingClientRect()
  const rect = pair.getBoundingClientRect()
  expect(pair.querySelector('svg')).toBeVisible()
  expect(getComputedStyle(pair).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  expect(getComputedStyle(pair).backgroundColor).not.toBe(getComputedStyle(setup).backgroundColor)
  expect(setup.getBoundingClientRect().bottom).toBeLessThan(bounds.top)
  expect(setup.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  expect(rect.top - list.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(8)
  expect(rect.height).toBeGreaterThanOrEqual(44)
  expect(rect.left - bounds.left).toBeGreaterThanOrEqual(12)
  expect(bounds.right - rect.right).toBeGreaterThanOrEqual(12)
  expect(bounds.bottom - rect.bottom).toBeGreaterThanOrEqual(12)
  links[0].focus()
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(heading).toHaveFocus()
  expect(getComputedStyle(heading).outlineStyle).not.toBe('none')
  links.at(-1)!.focus()
  await userEvent.keyboard('{Tab}')
  expect(pair).toHaveFocus()
  expect(getComputedStyle(pair).outlineStyle).not.toBe('none')
}

function tileOrder(root: HTMLElement) {
  return [...root.querySelectorAll('.panels .tile h2')].map((heading) =>
    heading.textContent?.trim(),
  )
}

// Sample the rendered gap, since a computed border image can still be clipped
// or covered by the hovered link. Keep the synthetic capture in memory.
async function checkDivider(tile: HTMLElement, previous: HTMLElement, row: HTMLElement) {
  const image = new Image()
  image.src = `data:image/png;base64,${await page.screenshot({ element: tile, save: false })}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0)
  const bounds = tile.getBoundingClientRect()
  const rect = row.getBoundingClientRect()
  const gap = rect.top - previous.getBoundingClientRect().bottom
  expect(gap).toBeCloseTo(4)
  const radius = parseFloat(getComputedStyle(row).borderTopLeftRadius)
  expect(radius).toBeGreaterThan(0)
  const scale = canvas.width / bounds.width
  const x = Math.round((rect.left - bounds.left) * scale)
  const y = Math.round((rect.top - bounds.top - gap / 2) * scale)
  const width = Math.round(rect.width * scale)
  const inset = Math.round(radius * scale)
  // Allow for fractional layout coordinates when the screenshot is cropped.
  const pixels = context.getImageData(x - 4, y - 1, width + 4, 3)
  const colors = new Uint32Array(pixels.data.buffer)
  const lines = [0, 1, 2].map((i) => colors.subarray(i * pixels.width, (i + 1) * pixels.width))
  const line = lines.find((strip) => strip[4 + Math.floor(width / 2)] !== strip[0])
  expect(line, 'visible divider between hovered and previous row').toBeDefined()
  for (const edge of [line!.slice(4, 4 + inset), line!.slice(-inset)]) {
    expect(
      edge.every((color) => color === line![0]),
      'divider clears both rounded corners',
    ).toBe(true)
  }
}

test.each(['tabs', 'devices'])(
  '%s rows keep inset dividers on hover and show keyboard focus',
  async (name) => {
    await page.viewport(1440, 1000)
    const { root } = await mountOverview()
    const tile = root.querySelector<HTMLElement>(`.${name}-tile`)!
    const [first, row] = tile.querySelectorAll<HTMLAnchorElement>('li a')
    const title = row.querySelector('bdi')!
    await userEvent.hover(title)
    await Promise.all(row.getAnimations().map((animation) => animation.finished))
    expect(row.matches(':hover')).toBe(true)
    expect(getComputedStyle(row).backgroundColor).not.toBe(getComputedStyle(first).backgroundColor)
    for (
      let part: Element | null = title;
      part && part !== row.parentElement;
      part = part.parentElement
    ) {
      expect(getComputedStyle(part).textDecorationLine).not.toContain('underline')
    }
    await checkDivider(tile, first, row)
    first.focus()
    await userEvent.keyboard('{Tab}')
    expect(row).toHaveFocus()
    const focus = getComputedStyle(row)
    expect(focus.outlineStyle).toBe('solid')
    expect(parseFloat(focus.outlineWidth)).toBeGreaterThanOrEqual(2)
    expect(parseFloat(focus.outlineOffset)).toBeLessThanOrEqual(-parseFloat(focus.outlineWidth))
    expect(focus.outlineColor).toBe('rgb(255, 152, 92)')
  },
)

test('Overview icons stay compact at 900 × 620, even before styles load', async () => {
  await page.viewport(900, 620)
  const { root } = await mountOverview()
  const check = root.querySelector<SVGSVGElement>('.recovery-tile .state svg')!
  expect(check).toHaveAttribute('width', '21')
  expect(check).toHaveAttribute('height', '21')
  expect(check).toHaveAttribute('fill', 'none')
  expect(getComputedStyle(check.querySelector('circle')!).fill).toBe('none')
  for (const icon of root.querySelectorAll('.panels svg')) {
    expect(icon.hasAttribute('width')).toBe(true)
    expect(icon.hasAttribute('height')).toBe(true)
    const { width, height } = icon.getBoundingClientRect()
    expect(Math.max(width, height)).toBeLessThanOrEqual(36)
  }
})

test('showing more devices focuses the first newly visible device', async () => {
  await page.viewport(1280, 720)
  const { root } = await mountOverview(true, true, true)
  const more = root.querySelector<HTMLButtonElement>('.devices-tile .more')!
  more.focus()
  await userEvent.keyboard('{Enter}')
  expect(root.querySelectorAll('.devices-tile li a')[6]).toHaveFocus()
  more.click()
  await expect.element(page.getByText('Device 15', { exact: true })).toBeVisible()
})

test('local tab search opens matches and restores browsing state on clear', async () => {
  await page.viewport(390, 800)
  const { root } = await mountOverview(true, true, true)
  const tile = root.querySelector<HTMLElement>('.tabs-tile')!
  const search = page.getByRole('searchbox', { name: /Search loaded tabs/ })
  await page.getByRole('button', { name: /Show more tabs/ }).click()
  await page.getByRole('button', { name: /Phone.*3 tabs/ }).click()
  await search.fill('calendar')
  await expect.element(page.getByText('Found 6 tabs · 6 devices on this page')).toBeVisible()
  expect(tile.querySelectorAll('li a')).toHaveLength(6)
  expect(tile.querySelectorAll('.toggle[aria-expanded=true]')).toHaveLength(6)
  await search.fill('books.example')
  await expect.element(page.getByText('Found 55 tabs on this page')).toBeVisible()
  expect(tile.querySelectorAll('li a')).toHaveLength(6)
  await search.fill('previous.example')
  await expect.element(page.getByText('No matching tabs on this page.')).toBeVisible()
  expect(tile.querySelector('.groups')).toBeNull()
  await page.getByRole('button', { name: 'Clear tab search' }).click()
  await expect.element(search).toHaveFocus()
  expect(tile.querySelectorAll('li a')).toHaveLength(15)
  expect(tile.querySelectorAll('.toggle')).toHaveLength(6)
  await search.fill('Reading 20')
  await expect.element(page.getByText('Found 1 tab on this page')).toBeVisible()
  await userEvent.keyboard('{Escape}')
  expect(tile.querySelectorAll('li a')).toHaveLength(15)
})

test('one open group can be collapsed to browse every loaded device', async () => {
  await page.viewport(1280, 720)
  const { root } = await mountOverview(true, true, true)
  const tile = root.querySelector<HTMLElement>('.tabs-tile')!
  await page.getByRole('button', { name: 'Collapse all devices' }).click()
  expect(tile.querySelectorAll('.toggle[aria-expanded=false]')).toHaveLength(7)
  expect(tile.querySelector('.toggle')).toHaveFocus()
  await page.getByRole('button', { name: 'Expand all devices' }).click()
  expect(tile.querySelectorAll('.toggle[aria-expanded=true]')).toHaveLength(7)
  expect(tile.querySelectorAll('.device:first-child li a')).toHaveLength(6)
})

test('returning from a long tab group exposes all loaded devices and keeps progress', async () => {
  await page.viewport(390, 800)
  const { root } = await mountOverview(true, true, true)
  const tile = root.querySelector<HTMLElement>('.tabs-tile')!
  await page.getByRole('button', { name: /Show more tabs/ }).click()
  await page.getByRole('button', { name: 'Back to device list' }).click()
  expect(tile.querySelectorAll('.toggle[aria-expanded=false]')).toHaveLength(7)
  expect(tile.querySelector('.toggle')).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  expect(tile.querySelectorAll('li a')).toHaveLength(12)
  await page.getByRole('button', { name: /Phone.*3 tabs/ }).click()
  await page.getByRole('button', { name: 'Collapse all devices' }).click()
  expect(tile.querySelector('li a')).toBeNull()
  expect(tile.querySelector('.toggle')).toHaveFocus()
})

test.each([1760, 880, 390, 320])('tab disclosures use page scrolling at %ipx', async (width) => {
  await page.viewport(width, 720)
  const { root } = await mountOverview(true, true, true)
  const tile = root.querySelector<HTMLElement>('.tabs-tile')!
  const list = tile.querySelector<HTMLElement>('.groups')!
  const groups = list.querySelectorAll<HTMLElement>('.device')
  const more = groups[0].querySelector<HTMLButtonElement>('.more')!
  const rows = groups[0].querySelectorAll<HTMLAnchorElement>('li a')
  const toggles = list.querySelectorAll<HTMLButtonElement>('.toggle')
  expect(tile.querySelector('.total')!.textContent).toBe('69 tabs · 7 devices on this page')
  expect(tile.querySelector('a[href="/devices"]')).toBeNull()
  expect(tile.querySelector('select')).toBeNull()
  expect(tile.querySelector('input')!.getBoundingClientRect().width).toBeCloseTo(
    list.getBoundingClientRect().width,
    1,
  )
  expect(tile.scrollWidth).toBeLessThanOrEqual(tile.clientWidth)
  expect(toggles).toHaveLength(6)
  expect(toggles[0]).toHaveAttribute('aria-expanded', 'true')
  expect(toggles[0]).toHaveAccessibleName(/Home laptop.*61 tabs/)
  expect(list.querySelectorAll('[aria-expanded=false]')).toHaveLength(5)
  expect(list.querySelectorAll('li a')).toHaveLength(6)
  expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
  for (const el of [list, root.querySelector('.devices-tile ul')!]) {
    expect(el.scrollHeight).toBeLessThanOrEqual(el.clientHeight + 1)
  }
  for (const control of tile.querySelectorAll('button, a, input')) {
    expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  }
  rows[5].focus()
  await userEvent.keyboard('{Tab}')
  expect(more).toHaveFocus()
  expect(getComputedStyle(more).outlineStyle).toBe('solid')
  await userEvent.keyboard('{Enter}')
  expect(groups[0].querySelectorAll('li a')[6]).toHaveFocus()
  toggles[0].focus()
  await userEvent.keyboard('{Enter}{Tab}')
  expect(toggles[1]).toHaveFocus()
  expect(groups[0].querySelector('ul')).toBeNull()
  await userEvent.keyboard('{Enter}')
  expect(groups[1].querySelectorAll('li a')).toHaveLength(3)
  toggles[0].focus()
  await userEvent.keyboard('{Enter}')
  expect(groups[0].querySelectorAll('li a')).toHaveLength(12)
  expect(toggles[1]).toHaveAttribute('aria-expanded', 'true')
  list.querySelector<HTMLButtonElement>(':scope > .more')!.focus()
  await userEvent.keyboard('{Enter}')
  expect(list.querySelectorAll('.toggle')[6]).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  expect(list.querySelectorAll('.toggle')[6]).toHaveAttribute('aria-expanded', 'true')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect.element(page.getByText('Page 2')).toBeVisible()
  await expect.element(page.getByText('No web tabs on this page.')).toBeVisible()
  expect(tile.querySelector('.toggle, li a')).toBeNull()
  await page.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect.element(page.getByText('Page 1')).toBeVisible()
  expect(tile.querySelectorAll('[aria-expanded=true]')).toHaveLength(1)
  expect(tile.querySelectorAll('li a')).toHaveLength(6)
})

function compactStorage(root: HTMLElement) {
  const storage = root.querySelector<HTMLElement>('.storage')!
  expect(storage.innerText).not.toMatch(/%|Browsing history|Review reset & deletion/)
  expect(storage.querySelectorAll('a, button')).toHaveLength(1)
  expect(storage.querySelector('h2 a')).toHaveAttribute('href', '/settings/account#data')
  const values = [...storage.querySelectorAll('dd')]
  expect(values[0].textContent).toContain('MiB')
  expect(values[2].textContent).toBe('12')
  const usage = storage.querySelector('dl')!.getBoundingClientRect()
  expect(usage.height).toBeLessThan(80)
  for (const value of values) {
    const rect = value.getBoundingClientRect()
    expect(rect.top).toBeLessThan(usage.top + usage.height / 2)
    expect(rect.bottom).toBeGreaterThan(usage.top + usage.height / 2)
  }
  const bounds = storage.getBoundingClientRect()
  expect(bounds.height).toBeLessThan(180)
  expect(bounds.bottom - usage.bottom).toBeLessThan(32)
  return bounds.height
}

test.each([true, false])('compact storage on a tall desktop (saved: %s)', async (saved) => {
  await page.viewport(1440, 1400)
  const { root } = await mountOverview(false, saved)
  const height = compactStorage(root)
  if (saved) {
    const topRowBottom = Math.max(
      root.querySelector('.storage')!.getBoundingClientRect().bottom,
      root.querySelector('.recovery-tile')!.getBoundingClientRect().bottom,
    )
    const gap = root.querySelector('.tabs-tile')!.getBoundingClientRect().top - topRowBottom
    expect(gap).toBeGreaterThanOrEqual(16)
    expect(gap).toBeLessThanOrEqual(24)
  } else {
    await page.getByRole('button', { name: 'Enter recovery key' }).click()
    await expect.element(page.getByPlaceholder('Paste your recovery key')).toBeEnabled()
    expect(compactStorage(root)).toBe(height)
  }
})

test('locked mobile puts recovery before storage and its shortcuts', async () => {
  await page.viewport(360, 800)
  const { root } = await mountOverview(false, false)
  expect(tileOrder(root)).toEqual(['Recovery key', 'Storage'])
  expect(root.querySelector('#overview header a[href="/setup"]')).toHaveAccessibleName(
    'Set up a new device',
  )
  root.querySelector<HTMLElement>('.recovery-tile summary')!.focus()
  await userEvent.keyboard('{Tab}')
  await expect
    .element(page.getByRole('link', { name: 'Storage — view by collection' }))
    .toHaveFocus()
  expect(root.querySelectorAll('.storage a, .storage button')).toHaveLength(1)
})

test('shortcut fills and labels switch themes together, including on hover', async () => {
  await page.viewport(1024, 844)
  const { root } = await mountOverview()
  const cards = root.querySelectorAll<HTMLElement>('.shortcuts a')
  const storage = root.querySelector<HTMLElement>('.storage')!
  const theme = document.documentElement.dataset
  for (const card of cards) {
    for (const hovered of [false, true]) {
      await userEvent.hover(hovered ? card : storage)
      for (const mode of ['light', 'dark']) {
        theme.theme = mode
        const dark = mode === 'dark'
        const panel = dark ? 'rgb(24, 35, 69)' : 'rgb(248, 249, 255)'
        const soft = dark ? 'rgb(38, 54, 95)' : 'rgb(237, 241, 255)'
        await poll(() => {
          expect(getComputedStyle(card).backgroundColor).toBe(hovered ? soft : panel)
          const ink = dark ? 'rgb(246, 247, 255)' : 'rgb(39, 39, 65)'
          const accent = dark ? 'rgb(173, 191, 255)' : 'rgb(52, 89, 201)'
          expect(getComputedStyle(card.querySelector('span')!).color).toBe(hovered ? accent : ink)
        })
      }
    }
  }
})

test.each([320, 390, 1024, 1200, 1280, 1440])('storage shortcuts at %ipx', async (width) => {
  await page.viewport(width, width === 1280 ? 720 : 844)
  const { root } = await mountOverview(true, width > 390)
  const stack = root.querySelector<HTMLElement>('.storage-stack')!
  const cards = [...stack.querySelectorAll<HTMLAnchorElement>('.shortcuts a')]
  expect(cards).toHaveLength(2)
  const storage = stack.querySelector<HTMLAnchorElement>('h2 a')!
  const bounds = stack.querySelector('.storage')!.getBoundingClientRect()
  const [left, right] = cards.map((card) => card.getBoundingClientRect())
  expect(left.width).toBeCloseTo(right.width, 1)
  expect(left.top).toBe(right.top)
  expect(left.bottom).toBe(right.bottom)
  expect(left.left).toBe(bounds.left)
  expect(right.right).toBeCloseTo(bounds.right, 1)
  expect(right.left - left.right).toBeGreaterThanOrEqual(16)
  expect(left.top - bounds.bottom).toBeCloseTo(right.left - left.right, 1)
  if (width >= 1200) {
    expect(left.bottom).toBeCloseTo(
      root.querySelector('.recovery-tile')!.getBoundingClientRect().bottom,
      1,
    )
  }
  for (const [i, card] of cards.entries()) {
    const name = i ? 'history' : 'bookmarks'
    expect(card).toHaveAccessibleName(i ? 'History' : 'Bookmarks')
    const label = card.querySelector('span')!
    const lineHeight = parseFloat(getComputedStyle(label).lineHeight)
    expect(label.clientHeight).toBeLessThanOrEqual(Math.ceil(lineHeight))
    expect(card.clientHeight).toBeGreaterThanOrEqual(44)
    expect(card.clientHeight).toBeLessThanOrEqual(84)
    expect(card).toHaveAttribute('href', `/${name}`)
    const image = card.querySelector('img')!
    expect(image).toHaveAttribute('alt', '')
    expect(image).toHaveAttribute('src', `/images/overview-${name}.svg`)
    expect(getComputedStyle(card).backgroundImage).toBe('none')
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
    await image.decode()
  }
  if (width === 1280) {
    const shortcuts = stack.querySelector<HTMLElement>('.shortcuts')!
    const list = root.querySelector('.tabs-tile .groups')!
    expect(list.getBoundingClientRect().top).toBeGreaterThan(
      shortcuts.getBoundingClientRect().bottom,
    )
  }
  await userEvent.hover(storage)
  await Promise.all(cards.flatMap((c) => c.getAnimations().map((a) => a.finished)))
  const idle = getComputedStyle(cards[0]).borderColor
  await userEvent.hover(cards[0])
  await expect.poll(() => getComputedStyle(cards[0]).borderColor).not.toBe(idle)
  expect(getComputedStyle(cards[0].querySelector('img')!).transform).toBe('none')
  await userEvent.hover(storage)
  storage.focus()
  for (const card of cards) {
    await userEvent.keyboard('{Tab}')
    expect(card).toHaveFocus()
    expect(getComputedStyle(card).outlineStyle).toBe('solid')
  }
})

test.each([1760, 1024, 360])('unlocked workspace at %ipx', async (width) => {
  await page.viewport(width, 960)
  const { root } = await mountOverview(width !== 1024)
  const tiles = [...root.querySelectorAll('.tile')].map((tile) => tile.getBoundingClientRect())
  expect(tiles).toHaveLength(4)
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
  if (width === 360) {
    expect(tileOrder(root)).toEqual(['Open tabs', 'Devices', 'Storage', 'Recovery key'])
    expect(root.querySelector('.tabs-tile li a')!.getBoundingClientRect().top).toBeLessThan(350)
    for (let i = 1; i < tiles.length; i++)
      expect(tiles[i].top - tiles[i - 1].bottom).toBeGreaterThanOrEqual(16)
  } else {
    expect(tileOrder(root)).toEqual(['Storage', 'Recovery key', 'Open tabs', 'Devices'])
    const [storage, recovery, tabs, devices] = tiles
    expect(tabs.top - storage.bottom).toBeGreaterThanOrEqual(16)
    expect(tabs.width).toBeGreaterThan(devices.width)
    expect(tabs.left).toBe(storage.left)
    expect(devices.left).toBe(recovery.left)
    expect(devices.top).toBe(tabs.top)
    expect(devices.left - tabs.right).toBeGreaterThanOrEqual(16)
  }
  await checkDeviceActions(root)
  if (width === 360) {
    await userEvent.keyboard('{Tab}')
    await expect
      .element(page.getByRole('link', { name: 'Storage — view by collection' }))
      .toHaveFocus()
  }
})

test.each([true, false])(
  'inline unlock, keyboard previews and lock (linked: %s)',
  async (linked) => {
    await page.viewport(1280, 960)
    const { root, account, key, devices } = await mountOverview(linked, false)
    const href = location.href
    expect(root.querySelectorAll('.tile')).toHaveLength(2)
    await page.getByRole('button', { name: 'Enter recovery key' }).click()
    const input = page.getByPlaceholder('Paste your recovery key')
    await expect.element(input).toBeEnabled()
    expect(root.querySelectorAll('#entry')).toHaveLength(1)
    await input.fill(key)
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await previews(root)
    expect(location.href).toBe(href)
    expect(root.querySelector('#overview header a[href^="/setup"]')).toHaveAttribute(
      'href',
      '/setup',
    )
    root.querySelectorAll<HTMLAnchorElement>('.tabs-tile li a')[5].focus()
    await userEvent.keyboard('{Tab}')
    await expect.element(page.getByRole('button', { name: /Show more tabs/ })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect
      .element(page.getByRole('link', { name: /A field guide to garden birds/ }))
      .toHaveFocus()
    expect(root.querySelectorAll('.tabs-tile li a')).toHaveLength(7)
    expect(root.querySelector('.tabs-tile a[href*="previous.example"]')).toBeNull()
    for (const selector of ['.tabs-tile .groups', '.devices-tile ul']) {
      const list = root.querySelector<HTMLElement>(selector)!
      const links = [...list.querySelectorAll('a')]
      links[0].focus()
      for (let i = 1; i < links.length; i++) await userEvent.keyboard('{Tab}')
      expect(links.at(-1)).toHaveFocus()
      expect(list.scrollTop).toBe(0)
    }
    const destination = `/devices#${await deviceAnchor(account.did, '5')}`
    const last = document.activeElement as HTMLAnchorElement
    expect(last).toHaveAttribute('href', destination)
    let followed = ''
    last.addEventListener(
      'click',
      (event) => {
        event.preventDefault()
        followed = last.pathname + last.hash
      },
      { once: true },
    )
    await userEvent.keyboard('{Enter}')
    expect(followed).toBe(destination)
    const target = document.createElement('div')
    const browser = createApp(DeviceBrowser, {
      did: account.did,
      devices,
      skipped: 0,
      tabsUnavailable: false,
      rename: vi.fn(),
      remove: vi.fn(),
    })
    try {
      history.replaceState(history.state, '', followed)
      document.body.append(target)
      browser.mount(target)
      await expect.element(page.getByRole('heading', { name: /Travel laptop/ })).toHaveFocus()
    } finally {
      browser.unmount()
      target.remove()
      history.replaceState(history.state, '', href)
    }
    await page.getByRole('button', { name: /Browser options/ }).click()
    await page.getByRole('button', { name: 'Lock Sync data' }).click()
    await expect.element(page.getByRole('button', { name: 'Enter recovery key' })).toBeVisible()
    expect(root.querySelectorAll('.tile')).toHaveLength(2)
    expect(root.textContent).not.toContain('Travel laptop')
    expect(root.textContent).not.toContain(pages[0][0])
  },
)
