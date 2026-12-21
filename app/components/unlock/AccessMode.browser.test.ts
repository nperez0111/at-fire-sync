import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { poll } from '../../../test/support/poll'
import { page } from 'vitest/browser'
import { createApp, h, Suspense } from 'vue'
import { derive } from '../../../src/client/keys.js'
import { inspectTrust, notifyLock, type LibraryAccount } from '../../../src/client/library-trust'
import { legacyPause } from '../../../test/support/legacy-pause'
import { openInspector } from '../../../src/client/inspector'
import { forgetBrowser } from '../../../src/client/browser-access'
import CollectionPage from '../../pages/settings/collections/[collection].vue'

vi.mock('../../../src/client/inspector', async (original) => ({
  ...(await original<typeof import('../../../src/client/inspector')>()),
  openInspector: vi.fn(async () => ({
    page: async () => ({
      records: [{ id: 'one', modified: 1700000000, value: { id: 'one', title: 'Private' } }],
    }),
  })),
}))

const editor = page.getByRole('textbox', { name: 'Record JSON' })
const key = '1700000000000-' + 'A'.repeat(86)
let account: LibraryAccount & { name: string }

function mountTab() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(Suspense, null, { default: () => h(CollectionPage) }) })
  app.mount(root)
  onTestFinished(() => {
    app.unmount()
    root.remove()
  })
  return root
}

async function unlock() {
  await page.getByLabelText('Recovery key', { exact: true }).fill(key)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect.element(editor).toBeVisible()
}

beforeEach(async () => {
  account = {
    did: `did:plc:${crypto.randomUUID()}`,
    name: 'alice.example',
    binding: 'session',
    trustBinding: 'link',
    keyId: (await derive(key.match(/^(\d+)-(.+)$/))).kid,
  }
  vi.stubGlobal('useRoute', () => ({
    path: '/settings/collections/custom',
    params: { collection: 'custom' },
  }))
  vi.stubGlobal('usePageData', async () => account)
  vi.stubGlobal('fetch', async (path: string) =>
    path === '/passkey/load'
      ? Response.json({ did: account.did, entries: [] })
      : new Response(null, { status: 204 }),
  )
  onTestFinished(async () => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    await forgetBrowser(account.did)
  })
  mountTab()
  await unlock()
})

test('retrying automatic unlock preserves the active revision and a sibling inspector draft', async () => {
  const draft = '{"id":"one","title":"Unsaved"}'
  await editor.fill(draft)
  const sibling = editor.element() as HTMLTextAreaElement
  const { revision } = await inspectTrust(account)
  expect(revision).toBeDefined()
  vi.mocked(openInspector).mockRejectedValueOnce(new Error('Transient failure'))
  const retrying = mountTab()
  await expect.element(page.getByText('Couldn’t open your data. Try again.')).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()
  await poll(() => expect(retrying.querySelector('textarea')).toBeTruthy())
  window.dispatchEvent(new Event('focus'))
  expect((await inspectTrust(account)).revision).toBe(revision)
  expect(sibling.isConnected).toBe(true)
  expect(sibling.value).toBe(draft)
})

async function unlockAfterPause() {
  await legacyPause(account.did)
  notifyLock({ did: account.did, binding: account.binding, forget: false })
  await unlock()
}

test('a paused key requires credentials and a new draft lasts until lock', async () => {
  await page.viewport(1150, 760)
  await unlockAfterPause()
  await editor.fill('{"id":"one","title":"Unsaved"}')
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000)
  document.dispatchEvent(new Event('visibilitychange'))
  await expect.element(editor).toHaveValue('{"id":"one","title":"Unsaved"}')
  await page.getByRole('button', { name: /Browser options/ }).click()
  await page.getByRole('button', { name: 'Lock Sync data' }).click()
  await expect.element(editor).not.toBeInTheDocument()
  await expect.element(page.getByRole('button', { name: 'Continue' })).toBeVisible()
})
