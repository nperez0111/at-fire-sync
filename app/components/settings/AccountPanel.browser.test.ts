import { expect, onTestFinished, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { mountBrowser, viewport, visit } from '../../../test/support/mount-browser'
import { historyTotals } from '../../../test/support/settings-browser'
import type { AccountPageData } from '../../../shared/settings'
import AccountPanel from './AccountPanel.vue'
import '../../assets/css/base.css'

vi.mock('../../../src/client/browser-access', () => ({
  verifyBrowserSession: vi.fn(async () => {}),
  browserTrustState: vi.fn(),
  forgetBrowser: vi.fn(),
}))

const account = {
  did: 'did:plc:example',
  name: 'alice.example',
  binding: 'session',
  keyId: 'generation',
  trustBinding: 'browser',
}

function render(status: AccountPageData['status'] = {}, linked = true) {
  onTestFinished(() => {
    vi.resetAllMocks()
    vi.unstubAllGlobals()
  })
  return mountBrowser(AccountPanel, { account: { ...account, linked, status } })
}

test('identity links to recovery and the protected reset and deletion pages', async () => {
  const root = render()
  await expect
    .element(page.getByRole('heading', { name: `@${account.name}`, exact: true }))
    .toBeVisible()
  await expect.element(page.getByText(account.did)).not.toBeVisible()
  root.querySelector('summary')!.click()
  await expect.element(page.getByText(account.did)).toBeVisible()
  for (const [name, href] of [
    ['Passkeys & recovery', '/settings/recovery'],
    ['Manage devices', '/settings/clients'],
    ['Review Sync reset', '/reset'],
    ['Review account deletion', '/settings/delete'],
  ] as const) {
    await expect.element(page.getByRole('link', { name })).toHaveAttribute('href', href)
  }
})

test('Security links to recovery and device access without showing browser key state', async () => {
  const root = render()
  await expect.element(page.getByRole('link', { name: 'Passkeys & recovery' })).toBeVisible()
  const section = root.querySelector('#security')!
  expect(section.querySelector('button, [role=status]')).toBeNull()
  expect(section.textContent).not.toMatch(/This browser|Locked|15 minutes/)
  expect(section.querySelector('a')?.pathname).toBe('/settings/recovery')
})

test.each(['missing', 'uninitialized'] as const)(
  'without a link or saved access the security fragment lands on setup (%s)',
  async (spaceIssue) => {
    const root = render({ spaceIssue }, false)
    await expect.element(page.getByRole('heading', { name: 'Security' })).not.toBeInTheDocument()
    expect(root.querySelectorAll('#security')).toHaveLength(1)
    expect(root.querySelector<HTMLAnchorElement>('#security a')?.pathname).toBe('/setup')
  },
)

test('a failed Space lookup offers recovery instead of first-time setup', () => {
  const root = render({ spaceIssue: 'authorization' }, false)
  expect(root.querySelector('a[href="/setup"]')).toBeNull()
  expect(root.querySelector('#security')?.textContent).toBe('Data')
  expect(root.querySelector('#data a')?.getAttribute('href')).toBe(
    '/signin?returnTo=/settings/account',
  )
})

test('a deferred summary shows loading until the bound request returns verified totals', async () => {
  const pending = Promise.withResolvers<Response>()
  const read = vi.fn().mockReturnValue(pending.promise)
  vi.stubGlobal('fetch', read)
  const root = render({ summaryDeferred: true })
  await expect.element(page.getByText('Loading totals from your Space…')).toBeVisible()
  expect(root.innerText).not.toContain('0 KiB')
  pending.resolve(Response.json({ collections: { history: historyTotals } }))
  await expect
    .element(page.getByRole('link', { name: 'Inspect records in Browsing history (history)' }))
    .toBeVisible()
  expect(read).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledWith(
    '/api/workspace/summary',
    expect.objectContaining({ headers: { 'x-account-binding': account.binding } }),
  )
})

test('Account retries unavailable data once, then lets the user retry in place', async () => {
  const first = Promise.withResolvers<Response>()
  const second = Promise.withResolvers<Response>()
  const read = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  vi.stubGlobal('fetch', read)
  const root = render({ spaceIssue: 'unavailable' }, false)
  await expect.element(page.getByText('Loading totals from your Space…')).toBeVisible()
  expect(read).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledWith(
    '/api/workspace/summary',
    expect.objectContaining({ headers: { 'x-account-binding': account.binding } }),
  )
  expect(root.querySelector('a[href="/setup"]')).toBeNull()
  first.resolve(Response.json({ spaceIssue: 'unavailable' }))
  const retry = page.getByRole('button', { name: 'Retry loading totals' })
  await expect.element(retry).toBeVisible()
  expect(read).toHaveBeenCalledOnce()
  const button = retry.element() as HTMLButtonElement
  button.click()
  button.click()
  await expect.element(page.getByText('Loading totals from your Space…')).toBeVisible()
  expect(read).toHaveBeenCalledTimes(2)
  second.resolve(
    Response.json({ collections: { history: { count: 5, bytes: 42, modified: 123 } } }),
  )
  expect(root.querySelector('#data a[href="/history"]')).toBeNull()
  await expect
    .element(page.getByRole('link', { name: 'Inspect records in Browsing history (history)' }))
    .toBeVisible()
  expect(root.innerText).toContain('<1 KiB across 1 data type')
  expect(root.querySelector('a[href="/setup"]')).not.toBeNull()
  await expect.element(retry).not.toBeInTheDocument()
})

test.each([
  { width: 320, id: 'data' },
  { width: 360, id: 'data' },
  { width: 360, id: 'reset' },
])('initial #$id survives mobile layout changes at $width px', async ({ width, id }) => {
  await viewport(width, 640)
  visit(`/settings/account#${id}`)
  const row = historyTotals
  const collections = { history: row, prefs: row, tabs: row, bookmarks: row }
  const root = render({ collections }, false)
  const target = root.querySelector<HTMLElement>(`#${id}`)!
  // Simulate the stale offset left when the full navigation collapses on hydration.
  window.scrollTo(0, id === 'data' ? target.offsetTop + 300 : 0)
  await new Promise(requestAnimationFrame)
  expect(document.activeElement).toBe(target)
  expect(target.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
  expect(target.querySelector('h2')!.getBoundingClientRect().bottom).toBeLessThan(innerHeight)
  if (id === 'data') {
    const summary = target.querySelector('strong')!.getBoundingClientRect()
    expect(summary.top).toBeGreaterThan(0)
    expect(summary.bottom).toBeLessThan(innerHeight)
    const first = target.querySelector('li')!
    const title = first.querySelector('bdi')!.getBoundingClientRect()
    const chevron = first.querySelector('svg')!.getBoundingClientRect()
    expect(chevron.left - title.right).toBeGreaterThan(8)
  }
})

test('mobile section links skip the collection table and focus each destination', async () => {
  await viewport(320, 640)
  visit('/settings/account')
  const root = render({ collections: { history: historyTotals } })
  for (const id of ['data', 'security', 'reset']) {
    const section = document.getElementById(id)!
    root.querySelector<HTMLAnchorElement>(`nav a[href="#${id}"]`)!.click()
    expect(document.activeElement).toBe(section)
    expect(getComputedStyle(section).outlineStyle).toBe('none')
    expect(section.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    if (id === 'security') {
      expect(section.querySelector('a')!.getBoundingClientRect().bottom).toBeLessThan(
        window.innerHeight - 66,
      )
    }
  }
  expect(document.documentElement.scrollWidth).toBe(window.innerWidth)
})
