import { expect, test, vi } from 'vitest'
import { poll } from '../../../test/support/poll'
import { page } from 'vitest/browser'
import { createApp, h, Suspense } from 'vue'
import { derive } from '../../../src/client/keys.js'
import { CollectionConflictError } from '../../../src/client/collections/errors'
import { forgetBrowser } from '../../../src/client/browser-access'
import CollectionPage from '../../pages/settings/collections/[collection].vue'

// Keep the real panel and editor mounted around a disposable inspector session.
vi.mock('../workspace/Shell.vue', () => ({
  default: {
    inheritAttrs: false,
    setup: (_: unknown, { slots }: { slots: { default: () => unknown } }) => slots.default,
  },
}))
vi.mock('../../../src/client/inspector', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/client/inspector')>()),
  openInspector: async (
    _prepared: unknown,
    collection: string,
    signal: AbortSignal,
    unauthorized: () => void,
  ) => ({
    async page() {
      return {
        records: [
          { id: 'one', modified: 1700000000, value: { id: 'one', title: 'Private original' } },
        ],
      }
    },
    async save() {
      if (collection === 'conflict') throw new CollectionConflictError()
      unauthorized()
      signal.throwIfAborted()
      throw new Error('Untrusted response')
    },
  }),
}))

async function reviewDraft(collection: string, check: (root: HTMLElement) => Promise<void>) {
  const key = '1700000000000-' + 'A'.repeat(86)
  const { kid } = await derive(key.match(/^(\d+)-(.+)$/))
  const account = {
    did: `did:plc:${crypto.randomUUID()}`,
    name: 'alice.example',
    binding: 'session',
    keyId: kid,
    trustBinding: 'link',
  }
  vi.stubGlobal('useRoute', () => ({ params: { collection } }))
  vi.stubGlobal('usePageData', async () => account)
  vi.stubGlobal('fetch', async (path: string) =>
    path === '/passkey/load'
      ? Response.json({ did: account.did, entries: [] })
      : new Response(null, { status: 204 }),
  )
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(Suspense, null, { default: () => h(CollectionPage) }) })
  try {
    app.mount(root)
    await poll(() => expect(root.querySelector<HTMLInputElement>('#backup')?.readOnly).toBe(false))
    root.querySelector<HTMLInputElement>('#backup')!.value = key
    expect(root.querySelector('#entry')?.textContent).not.toContain(account.name)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect.element(page.getByText(/leaving this page clears the draft/)).toBeVisible()
    await page
      .getByRole('textbox', { name: 'Record JSON' })
      .fill('{"id":"one","title":"Private draft"}')
    await page.getByRole('button', { name: 'Review changes' }).click()
    await expect.element(page.getByText(/Private original/)).toBeVisible()
    await expect.element(page.getByText(/Private draft/)).toBeVisible()
    await page.getByRole('checkbox').click()
    await page.getByRole('button', { name: 'Confirm save' }).click()
    await check(root)
  } finally {
    app.unmount()
    root.remove()
    vi.unstubAllGlobals()
    await forgetBrowser(account.did)
  }
}

test('authorization loss during a write clears the comparison and returns to unlock', async () => {
  await reviewDraft('custom', async (root) => {
    await expect.element(page.getByText(/Your sign-in changed/)).toBeVisible()
    expect(root.textContent).not.toMatch(/Private original|Private draft|Untrusted response/)
    expect(root.querySelector('textarea')).toBeNull()
  })
})

test('a trusted conflict protects unsaved changes until discard, then offers reload', async () => {
  await reviewDraft('conflict', async (root) => {
    const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    const reload = page.getByRole('link', { name: 'Reload collection' })
    expect(leave()).toBe(false)
    expect(root.textContent).toContain('Private draft')
    await expect.element(reload).not.toBeInTheDocument()
    await expect
      .element(page.getByRole('button', { name: /Discard and lock|Discard and pause/i }))
      .not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Discard draft' }).click()
    await expect.element(reload).toBeVisible()
    expect(leave()).toBe(true)
    expect(root.textContent).not.toContain('Private draft')
    expect(root.textContent).toContain('Private original')
  })
})
