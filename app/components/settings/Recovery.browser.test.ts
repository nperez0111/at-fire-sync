import { afterEach, expect, onTestFinished as cleanup, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h, Suspense, type Component } from 'vue'
import Recovery from '../../pages/settings/recovery.vue'
import DeleteAccount from '../../pages/settings/delete.vue'
import Reset from '../../pages/reset.vue'
import '../../assets/css/base.css'

vi.mock('../../../src/client/passkey.js', () => ({ supported: async () => true }))
vi.mock('../../../src/client/session.js', () => ({ recalled: async () => null }))

function mount(component: Component, pending = false, unlinked = false) {
  vi.stubGlobal('usePageData', async () =>
    unlinked
      ? { unlinked: true }
      : { did: 'did:plc:test', binding: 'session', checksum: 'test', csrf: 'test', pending },
  )
  vi.stubGlobal('fetch', async () =>
    Response.json({ entries: [{ name: 'Phone', envelope: { id: 'phone' } }] }),
  )
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(Suspense, null, { default: () => h(component) }) })
  app.mount(root)
  return () => {
    app.unmount()
    root.remove()
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

async function checkSecondaryLink(name: string, href: string) {
  const link = page.getByRole('link', { name, exact: true })
  await expect.element(link).toHaveAttribute('href', href)
  const element = link.element()
  expect(element).toHaveClass('pill')
  expect(element).not.toHaveClass('primary')
  expect(element.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
}

test('saved key checks and passkey recovery are discoverable before reset on a phone', async ({
  onTestFinished,
}) => {
  await page.viewport(320, 640)
  onTestFinished(mount(Recovery))
  await expect.element(page.getByText('Keep your working devices signed in.')).toBeVisible()
  await expect.element(page.getByText(/does not expire.*15 minutes/)).toBeVisible()
  const key = page.getByLabelText('Saved recovery key')
  await expect.element(key).toBeVisible()
  await key.fill('incomplete')
  await page.getByRole('button', { name: 'Check key locally' }).click()
  await expect.element(page.getByText(/Paste the full recovery key/)).toBeVisible()
  await expect.element(key).toHaveValue('')
  await page.getByText('Recover your key with a passkey').click()
  await expect.element(page.getByRole('button', { name: 'Show recovery key' })).toBeVisible()
  await checkSecondaryLink('Review reset options', '/reset')
  expect(document.documentElement.scrollWidth).toBe(window.innerWidth)
})

test('unlinked recovery explains the server boundary without loading passkeys', async ({
  onTestFinished,
}) => {
  await page.viewport(390, 740)
  onTestFinished(mount(Recovery, false, true))
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  await expect.element(page.getByText(/Firefox isn’t linked to this account/)).toBeVisible()
  await expect.element(page.getByText(/key saved in this browser can unlock/)).toBeVisible()
  await expect.element(page.getByText(/Keep your working devices signed in/)).toBeVisible()
  await expect.element(page.getByText(/new key, stop and check/)).toBeVisible()
  await expect.element(page.getByText(/passkey on another server/)).toBeVisible()
  await expect
    .element(page.getByRole('link', { name: 'View Space collections' }))
    .toHaveAttribute('href', '/settings/account#data')
  const action = page.getByRole('link', { name: 'View Space collections' }).element()
  expect(action.getBoundingClientRect().bottom).toBeLessThan(window.innerHeight - 100)
  await checkSecondaryLink('Firefox setup instructions', '/setup')
  expect(document.querySelector('#verification, input, form, a[href="/reset"]')).toBeNull()
  expect(request).not.toHaveBeenCalled()
})

test('reset offers recovery before reauthentication', async ({ onTestFinished }) => {
  onTestFinished(mount(Reset))
  const recovery = page.getByRole('link', { name: 'Review recovery options' })
  await expect.element(recovery).toHaveAttribute('href', '/settings/recovery')
  expect(recovery.element()).toHaveClass('pill', 'primary')
  expect(recovery.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  await expect
    .element(page.getByRole('button', { name: 'Sign in again to reset Sync' }))
    .toBeVisible()
  expect(document.querySelector('form')?.getAttribute('action')).toBe('/reset/login')
  await checkSecondaryLink('Cancel', '/settings/account#reset')
})

test('an interrupted reset keeps the retry warning instead of suggesting recovery', async ({
  onTestFinished,
}) => {
  onTestFinished(mount(Reset, true))
  await expect.element(page.getByRole('alert')).toBeVisible()
  await expect.element(page.getByText(/Sync is blocked until the reset finishes/)).toBeVisible()
  await expect
    .element(page.getByRole('link', { name: 'Review recovery options' }))
    .not.toBeInTheDocument()
  await checkSecondaryLink('Cancel', '/settings')
})

test('account deletion offers a secondary link back to account settings', async ({
  onTestFinished,
}) => {
  await page.viewport(320, 640)
  onTestFinished(mount(DeleteAccount))
  await checkSecondaryLink('Cancel', '/settings/account#reset')
  expect(document.querySelector('form')?.getAttribute('action')).toBe('/settings/delete/login')
  expect(document.documentElement.scrollWidth).toBe(window.innerWidth)
})

test.each([
  { name: 'unlinked recovery', component: Recovery, pending: false },
  { name: 'reset', component: Reset, pending: false },
  { name: 'interrupted reset', component: Reset, pending: true },
  { name: 'account deletion', component: DeleteAccount, pending: false },
])('$name actions have equal heights and space between them', async ({ component, pending }) => {
  cleanup(mount(component, pending, component === Recovery))
  await expect
    .element(
      page.getByRole('link', {
        name: component === Recovery ? 'Firefox setup instructions' : 'Cancel',
      }),
    )
    .toBeVisible()
  for (const width of [320, 1024]) {
    await page.viewport(width, 800)
    const [first, second] = [...document.querySelectorAll('.account-actions .pill')].map(
      (element) => element.getBoundingClientRect(),
    )
    expect(first.height).toBeGreaterThanOrEqual(44)
    expect(second.height).toBe(first.height)
    expect(
      width === 320 ? second.top - first.bottom : second.left - first.right,
    ).toBeGreaterThanOrEqual(12)
    expect(document.documentElement.scrollWidth).toBe(window.innerWidth)
  }
})
