import { expect, onTestFinished, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { createApp, h, nextTick, Suspense } from 'vue'
import CollectionPage from '../../pages/settings/collections/[collection].vue'
import { forgetBrowser } from '../../../src/client/browser-access'
import { derive } from '../../../src/client/keys.js'
import { trust } from '../../../src/client/library-trust'
import { openInspector } from '../../../src/client/inspector'
import type { AccountPageData } from '../../../shared/settings'
import AccountData from './AccountData.vue'
import '../../assets/css/base.css'

vi.mock('../../../src/client/inspector', async (original) => ({
  ...(await original<typeof import('../../../src/client/inspector')>()),
  openInspector: vi.fn(),
}))

function render(status: AccountPageData['status'], linked = true) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(AccountData, { status, linked })
  app.mount(root)
  onTestFinished(() => {
    app.unmount()
    root.remove()
  })
  return root
}

const types = [
  'history',
  'bookmarks',
  'spaces',
  'passwords',
  'clients',
  'prefs',
  'Custom-1.test',
  'tabs',
  'forms',
  'crypto',
  'keys',
  'keyring',
  'meta',
  'logins',
  'passwords-salted',
  'creditcards',
  'addresses',
  'preferences',
  'addons',
  'extension-storage',
  'extension-storage-sync',
  'readinglist',
  'a'.repeat(32),
]
function fixtures(names: string[]) {
  return Object.fromEntries(
    names.map((name, i) => [
      name,
      {
        count: 250 - i * 10,
        bytes: 524288 - i * 23000,
        modified: Math.floor(Date.now() / 1000) - (i + 1) * 3600,
      },
    ]),
  )
}

test.each([320, 390, 1024])(
  'each collection is a single inspector target at %ipx',
  async (width) => {
    await page.viewport(width, 800)
    const root = render({ collections: fixtures(types) })
    await nextTick()
    const rows = [...root.querySelectorAll<HTMLElement>('ul li')]
    expect(rows).toHaveLength(types.length)
    const clicks: string[] = []
    root.addEventListener('click', (event) => {
      const link = (event.target as Element).closest('a')
      if (!link) return
      event.preventDefault()
      clicks.push(link.pathname)
    })
    for (const [i, row] of rows.entries()) {
      row.scrollIntoView({ block: 'center' })
      const path = `/settings/collections/${types[i]}`
      const link = row.querySelector<HTMLAnchorElement>('.item-row')!
      expect(row.querySelectorAll(`a[href="${path}"]`)).toHaveLength(1)
      expect(row.querySelectorAll('a, button')).toHaveLength(1)
      const box = row.getBoundingClientRect()
      expect(
        box.right - row.querySelector('svg')!.getBoundingClientRect().right,
      ).toBeLessThanOrEqual(12)
      expect(box.right - row.querySelector('progress')!.getBoundingClientRect().right).toBeCloseTo(
        width <= 390 ? 10 : 52,
        1,
      )
      for (const cell of row.querySelectorAll('.name bdi, .meta, .share, progress')) {
        const rect = cell.getBoundingClientRect()
        expect(
          document
            .elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
            ?.closest('a'),
        ).toBe(link)
      }
      const whitespace = document.elementFromPoint(
        box.left + 5,
        box.top + box.height / 2,
      ) as HTMLElement
      expect(whitespace).toBe(link)
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
      if (i) {
        expect(box.top - rows[i - 1].getBoundingClientRect().bottom).toBeCloseTo(4)
        expect(getComputedStyle(row).borderImageSource).toContain('12px')
      }
      whitespace.click()
      expect(clicks.pop()).toBe(path)
    }
    expect(root.innerText).toContain('512 KiB')
    expect(rows.at(-1)?.querySelector('bdi')).toHaveTextContent('a'.repeat(32))
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
    const first = rows[0]
    expect(first.querySelector('time')?.title).toBeTruthy()
    expect(first.querySelector('.meta')?.textContent).toContain('1 hour ago')
    await userEvent.click(first.querySelector('.share b')!)
    expect(clicks.pop()).toBe('/settings/collections/history')
    const inspect = first.querySelector<HTMLAnchorElement>('.item-row')!
    inspect.focus()
    await userEvent.keyboard('{Tab}')
    expect(rows[1].querySelector('.item-row')).toHaveFocus()
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
    expect(inspect).toHaveFocus()
    expect(getComputedStyle(inspect).outlineWidth).toBe('3px')
    await userEvent.keyboard('{Enter}')
    expect(clicks.pop()).toBe('/settings/collections/history')
    await userEvent.hover(inspect)
    await expect.poll(() => getComputedStyle(inspect).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  },
)

test.each([390, 1024])(
  'navigate from Account into the inspector and back at %ipx',
  async (width) => {
    await page.viewport(width, 800)
    const key = '1700000000000-' + 'A'.repeat(86)
    const { kid } = await derive(key.match(/^(\d+)-(.+)$/))
    const account = {
      did: `did:plc:${crypto.randomUUID()}`,
      name: 'test.example',
      binding: 'session',
      trustBinding: 'link',
      keyId: kid,
    }
    const initial = { href: location.href, state: history.state }
    const host = document.createElement('div')
    document.body.append(host)
    let app: ReturnType<typeof createApp> | undefined
    onTestFinished(async () => {
      app?.unmount()
      host.remove()
      history.replaceState(initial.state, '', initial.href)
      vi.unstubAllGlobals()
      await forgetBrowser(account.did)
    })
    history.replaceState(null, '', '/settings/account#data')
    const root = render({ collections: fixtures(types) })
    const list = root.querySelector('ul')!
    vi.stubGlobal(
      'fetch',
      async (path: string) =>
        new Response(null, { status: path === '/api/bookmarks/session' ? 204 : 403 }),
    )
    vi.stubGlobal('useRoute', () => ({
      path: location.pathname,
      params: { collection: location.pathname.split('/').at(-1) },
      query: {},
    }))
    vi.stubGlobal('usePageData', async (path: string) => {
      expect(path).toBe('/api' + location.pathname)
      return account
    })
    vi.mocked(openInspector)
      .mockClear()
      .mockImplementation(async (_, name) => ({
        page: async () => ({ records: [{ id: 'one', modified: 1, value: { id: 'one', name } }] }),
        save: vi.fn(),
      }))
    // Keep the test frame alive while exercising the destination page and native history.
    list.addEventListener('click', (event) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a.item-row')
      if (!link) return
      event.preventDefault()
      history.pushState(null, '', link.href)
      root.hidden = true
      app = createApp(() => h(Suspense, null, { default: () => h(CollectionPage) }))
      app.mount(host)
    })
    async function back() {
      history.back()
      await expect.poll(() => location.pathname + location.hash).toBe('/settings/account#data')
      app?.unmount()
      app = undefined
      root.hidden = false
    }
    await userEvent.click(list.querySelector('a[href="/settings/collections/spaces"]')!)
    await expect
      .poll(() => host.querySelector('#entry .destination')?.textContent)
      .toContain('spaces')
    expect(openInspector).not.toHaveBeenCalled()
    await back()
    await trust(account, key, undefined, new AbortController().signal)
    for (const link of list.querySelectorAll<HTMLAnchorElement>('.item-row')) {
      await userEvent.click(link)
      const name = link.pathname.split('/').at(-1)!
      await expect.poll(() => host.querySelector('.inspector header code')?.textContent).toBe(name)
      expect(vi.mocked(openInspector).mock.lastCall?.[1]).toBe(name)
      const editable = ['history', 'tabs', 'forms', 'spaces', 'Custom-1.test', 'a'.repeat(32)]
      expect(host.innerText).toContain(editable.includes(name) ? 'Editable JSON' : 'Read only')
      expect(host.querySelector('.back')).toHaveAttribute('href', '/settings/account#data')
      await back()
    }
  },
)

test('passwords have only the inspector link in Account Data', () => {
  const root = render({ collections: { passwords: { modified: 1, count: 1, bytes: 100 } } })
  expect(root.querySelectorAll('li a')).toHaveLength(1)
  expect(root.querySelector('.item-row')).toHaveAttribute('href', '/settings/collections/passwords')
})

test('preferences have a friendly label and an unambiguous inspector link', () => {
  const root = render({ collections: { prefs: { modified: 1, count: 1, bytes: 42 } } })
  expect(root.querySelector('.name')?.textContent).toContain('Preferences')
  expect(root.querySelector('.name')).not.toHaveTextContent('prefs')
  const link = root.querySelector<HTMLAnchorElement>('li a')
  expect(link).toHaveAccessibleName('Inspect records in Preferences (prefs)')
  expect(link?.pathname).toBe('/settings/collections/prefs')
})

test('collections show payload share in descending byte order and link to their inspectors', () => {
  const modified = 1700000000
  const root = render({
    collections: {
      spaces: { modified, count: 2, bytes: 100 },
      history: { modified, count: 18, bytes: 700 },
      bookmarks: { modified, count: 4, bytes: 200 },
    },
  })
  const rows = [...root.querySelectorAll('ul li')]
  expect(rows.map((row) => row.querySelector('.name bdi')?.textContent)).toEqual([
    'Browsing history',
    'Firefox bookmarks',
    'Zen Spaces',
  ])
  expect(rows.map((row) => row.querySelector<HTMLAnchorElement>('.item-row')?.pathname)).toEqual([
    '/settings/collections/history',
    '/settings/collections/bookmarks',
    '/settings/collections/spaces',
  ])
  expect(rows.map((row) => row.querySelector('progress')?.position)).toEqual([0.7, 0.2, 0.1])
  expect(rows[1]?.textContent).toContain('Firefox bookmarks')
  expect(rows[2]?.textContent).toContain('Zen Spaces')
  const inspect = rows[0]?.querySelector<HTMLAnchorElement>('.item-row')
  expect(inspect).toHaveAccessibleName('Inspect records in Browsing history (history)')
  expect(inspect?.pathname).toBe('/settings/collections/history')
  for (const row of rows) {
    const style = getComputedStyle(row.querySelector('.item-row')!)
    expect(style.textDecorationLine).toBe('none')
  }
  expect(root.innerText).toContain('inspect its records')
  expect(root.innerText).toContain('Share of encrypted data, largest first')
  expect(root.querySelector('ul')?.innerText).not.toContain('of synced data')
  expect(rows[0]?.textContent).toContain('70%')
  expect(rows[0]?.querySelector('time')?.dateTime).toBe(new Date(modified * 1000).toISOString())
  root.style.width = '280px'
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
  expect(root.innerText).toContain('18 records')
  expect(root.innerText).toContain('<1 KiB · 70%')
})

test('rounded sizes preserve tiny shares without exposing raw byte counts', () => {
  const root = render({
    collections: {
      history: { modified: 1, count: 18, bytes: 1572864 },
      tabs: { modified: 1, count: 1, bytes: 1 },
    },
  })
  root.style.width = '280px'
  expect(root.innerText).toContain('1.5 MiB across 2 data types')
  expect(root.innerText).toContain('>99.9%')
  expect(root.innerText).toContain('<0.1%')
  expect(root.querySelector('input')).toBeNull()
  expect(root.innerText).toContain('<1 KiB · <0.1%')
  expect(root.innerText).not.toMatch(/bytes?|1,572,86[45]/i)
  for (const element of root.querySelectorAll('[title], [aria-label]')) {
    expect(element.getAttribute('title') ?? element.getAttribute('aria-label')).not.toMatch(
      /bytes?|1,572,86[45]/i,
    )
  }
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
})

test('a zero-byte collection has a zero share', () => {
  const root = render({ collections: { history: { modified: 0, count: 0, bytes: 0 } } })
  expect(root.innerText).toContain('0%')
  expect(root.querySelector('progress')?.position).toBe(0)
})

test.each([true, false])(
  'an empty snapshot reports zero without asking for a sync (linked: %s)',
  (linked) => {
    const root = render({ collections: {} }, linked)
    expect(root.innerText).toContain('0 KiB across 0 data types')
    expect(root.innerText).not.toContain('Sync Now')
    expect(root.querySelector('a')).toBeNull()
  },
)

test.each([true, false])(
  'missing reports offer a retry without claiming an empty snapshot (linked: %s)',
  (linked) => {
    const root = render({}, linked)
    expect(root.innerText).toContain('Storage totals are unavailable')
    expect(root.innerText).not.toContain('0 KiB')
    expect(root.querySelector('button')).toHaveAccessibleName('Retry loading totals')
  },
)

test.each(['missing', 'uninitialized'] as const)(
  'only confirmed first-time accounts suggest setup (%s)',
  (spaceIssue) => {
    const root = render({ spaceIssue }, false)
    expect(root.innerText).toContain('Set up Firefox')
    expect(root.innerText).not.toContain('0 KiB')
    const linked = render({ spaceIssue }, true)
    expect(linked.innerText).not.toMatch(/Set up Firefox|0 KiB/)
    expect(linked.querySelector('button')).toHaveAccessibleName('Retry loading totals')
  },
)

test('unknown snapshot formats keep setup out of the recovery path', () => {
  const root = render({ spaceIssue: 'format' }, false)
  expect(root.innerText).toContain('Don’t reset Sync')
  expect(root.querySelector('button')).toHaveAccessibleName('Retry loading totals')
})

test('existing collections do not assume the browser is locked when Firefox is unlinked', () => {
  const row = { modified: 123, bytes: 42, count: 1 }
  const root = render({ collections: { bookmarks: row, spaces: row, tabs: row, '..': row } }, false)
  expect(root.innerText).toContain('<1 KiB across 4 data types')
  expect(root.innerText).toContain('browse without linking Firefox')
  expect(root.innerText).not.toContain('recovery key')
  expect(root.innerText).not.toContain('Sync Now')
  expect([...root.querySelectorAll('a')].map((link) => link.pathname)).toEqual([
    '/settings/collections/bookmarks',
    '/settings/collections/spaces',
    '/settings/collections/tabs',
  ])
})
