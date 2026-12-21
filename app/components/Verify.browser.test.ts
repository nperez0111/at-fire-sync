import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h } from 'vue'
import { connectFirefox } from '../../src/client/signin.ts'
import Verify from './Verify.vue'
import SiteHeader from './SiteHeader.vue'
import SiteBrand from './SiteBrand.vue'
import '../assets/css/base.css'

vi.mock('../../src/client/session.js', () => ({
  recalled: async () => null,
  setupKey: async () => ({ value: '1700000000000-' + 'a'.repeat(86), note: '' }),
}))
vi.mock('../../src/client/passkey.js', () => ({ supported: async () => false }))
vi.mock('../../src/client/signin.ts', () => ({
  newKey: vi.fn(),
  connectFirefox: vi.fn(async () => false),
  watchSync: vi.fn(),
}))

const root = document.createElement('div')
let app: ReturnType<typeof createApp>
function show(linked: boolean, reset = false) {
  vi.stubGlobal('fetch', async () => Response.json({ entries: [] }))
  document.body.append(root)
  app = createApp(Verify, { linked, username: 'alice.example', binding: 'test', reset })
  app.mount(root)
}

afterEach(() => {
  app.unmount()
  root.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

for (const [width, height] of [
  [360, 800],
  [390, 844],
] as const) {
  test(`Copy key fits above the fold at ${width}×${height}`, async () => {
    await page.viewport(width, height)
    document.body.append(root)
    app = createApp({
      render: () => [
        h(SiteHeader, { path: '/connect' }),
        h('main', [
          h(Verify, { linked: false, username: 'alice.example', binding: 'test', reset: false }),
        ]),
      ],
    })
    vi.stubGlobal('useState', () => ref(true))
    vi.stubGlobal('useRequestEvent', () => undefined)
    app.component('SiteBrand', SiteBrand)
    app.mount(root)
    const copy = page.getByRole('button', { name: 'Copy key' })
    await expect.element(copy).toBeVisible()
    await document.fonts.ready
    const rect = copy.element().getBoundingClientRect()
    expect(rect.bottom + window.scrollY).toBeLessThanOrEqual(height)
    expect(rect.left).toBeGreaterThanOrEqual(0)
    expect(rect.right).toBeLessThanOrEqual(width)
    expect(document.documentElement.scrollWidth).toBe(width)
  })
}

test('copy and local file verification still require explicit confirmation', async () => {
  show(false)
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const key = root.querySelector<HTMLInputElement>('#recovery')!
  const connect = page.getByRole('button', { name: 'Connect this profile' })
  await expect.element(connect).toBeDisabled()
  expect(root.innerText).toContain('Stop and check the server address and Atmosphere account')
  expect(root.innerText).toContain('Keep your original key')
  expect(key.type).toBe('password')
  expect(new FormData(key.form!).has('password')).toBe(false)
  await page.getByRole('button', { name: 'Copy key' }).click()
  expect(copy).toHaveBeenCalledWith(key.value)
  expect(root.innerText).toContain('Paste it into your password manager')
  await expect.element(connect).toBeDisabled()
  const file = root.querySelector<HTMLInputElement>('#key-file')!
  expect(file.closest('details')?.open).toBe(false)
  await page.getByText('Check your downloaded file (optional)').click()
  await page.getByRole('checkbox').click()
  await expect.element(connect).toBeEnabled()
  const transfer = new DataTransfer()
  transfer.items.add(new File([key.value], 'backup.txt'))
  file.files = transfer.files
  file.dispatchEvent(new Event('change'))
  await expect.element(page.getByText('The file matches your new recovery key.')).toBeVisible()
  await expect.element(connect).toBeDisabled()
  expect(file.value).toBe('')
})

test('after reset the new key is saved separately', async () => {
  show(false, true)
  await expect.element(page.getByRole('button', { name: 'Copy key' })).toBeVisible()
  expect(root.innerText).toContain('Sync was reset')
  expect(root.innerText).toContain('Save this key separately')
  expect(root.innerText).not.toContain('Already connected Firefox?')
})

test('returning users see their identity and recovery options before the pending screen', async () => {
  show(true)
  await expect.element(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  expect(root.innerText).toContain('alice.example')
  await page.getByText('Forgot your recovery key?').click()
  expect(root.innerText).toContain('Keep working devices signed in')
  expect(root.innerText).toContain('server address and Atmosphere account')
  expect(root.innerText).toContain('password manager')
  expect(root.innerText).toContain('passkey from the previous host won’t unlock Sync here')
  expect(root.querySelector('a[href="/settings/recovery"]')).toBeNull()
  await page.getByLabelText('Sync recovery key').fill('1700000000000-' + 'a'.repeat(86))
  await page.getByRole('button', { name: 'Connect this profile' }).click()
  await expect.element(page.getByRole('heading', { name: 'Connecting Firefox…' })).toBeVisible()
  expect(root.querySelector('#recovery')).toBeNull()
  expect(root.innerText).toContain('Firefox accepted your sign-in')
  expect(root.innerText).toContain('Keep Firefox open. Overview will open when syncing starts.')
  await expect
    .element(page.getByRole('link', { name: /Open Overview/ }))
    .toHaveAttribute('href', '/settings')
})

test('mobile dispatch stays pending without claiming Firefox acknowledged sign-in', async () => {
  vi.mocked(connectFirefox).mockResolvedValueOnce(true)
  show(true)
  await page.getByLabelText('Sync recovery key').fill('1700000000000-' + 'a'.repeat(86))
  await page.getByRole('button', { name: 'Connect this profile' }).click()
  await expect.element(page.getByRole('heading', { name: 'Connecting Firefox…' })).toBeVisible()
  expect(root.innerText).toContain('Keep Firefox open and check its Sync settings.')
  expect(root.innerText).not.toContain('Overview will open')
  expect(root.innerText).not.toContain('Firefox accepted')
})
