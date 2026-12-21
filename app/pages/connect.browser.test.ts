import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h, Suspense } from 'vue'
import Connect from './connect.vue'

test('a Space check can be retried, but fresh sign-in starts in Firefox', async ({
  onTestFinished,
}) => {
  vi.stubGlobal('usePageData', async () => ({ unavailable: true, status: 503 }))
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(Suspense, null, { default: () => h(Connect) }) })
  onTestFinished(() => {
    app.unmount()
    root.remove()
    vi.unstubAllGlobals()
  })
  app.mount(root)
  await expect
    .element(page.getByRole('link', { name: 'Try again' }))
    .toHaveAttribute('href', '/connect')
  expect(root.innerText).toContain('restart sign-in from Firefox on this device')
  expect(root.innerText).toContain('Keep any saved key.')
  expect(root.innerText).toContain('Signing in again can’t recover a lost key.')
  expect(root.querySelector('#key-form')).toBeNull()
  expect(root.querySelector('a[href^="/signin"]')).toBeNull()
})
