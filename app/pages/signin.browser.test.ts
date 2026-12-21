import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h, Suspense } from 'vue'
import type { SigninPage } from '../../shared/auth'
import Signin from './signin.vue'

const root = document.createElement('div')
let app: ReturnType<typeof createApp>

async function mount(data: SigninPage, signedIn = false) {
  vi.stubGlobal('useState', () => ({ value: signedIn }))
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useRequestURL', () => new URL('https://sync.example.org/signin'))
  vi.stubGlobal('useRequestEvent', () => undefined)
  vi.stubGlobal('usePageData', async () => data)
  document.body.append(root)
  app = createApp({ render: () => h(Suspense, null, { default: () => h(Signin) }) })
  app.mount(root)
  await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
}

afterEach(() => {
  app.unmount()
  root.remove()
  vi.unstubAllGlobals()
})

test('dashboard sign-in offers a way back without skipping reauthentication', async () => {
  await mount({ target: '/settings' }, true)
  expect(root.querySelector('a[href="/settings"]')).toBeVisible()
  expect(root.querySelector('input[name="return"]')).toHaveAttribute('value', '/settings')
  expect(root.querySelector('#handle')).toBeVisible()
})

test('an expired sign-in directs users back to Firefox without asking for a handle', async () => {
  await mount({ target: '/connect', error: 'expired' })
  expect(root.querySelector('[role="alert"]')).toHaveTextContent('Restart sign-in from Firefox')
  expect(root.querySelector('form')).toBeNull()
  expect(root.innerText).not.toContain('Enter your Bluesky')
  expect(root.querySelector('a[href="/setup"]')).toBeVisible()
})

test('pair sign-in explains the connection prerequisite and preserves the return path', async () => {
  await mount({ target: '/pair' })
  expect(root.innerText).toContain('Firefox connected on this server')
  expect(root.querySelector('input[name="return"]')).toHaveAttribute('value', '/pair')
  expect(root.querySelector('#handle')).toBeVisible()
  expect(root.innerText).toContain('only on your provider’s site')
})
