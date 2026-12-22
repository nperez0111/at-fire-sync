import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { asyncPage, mountBrowser } from '../../test/support/mount-browser'
import type { SigninPage } from '../../shared/auth'
import Signin from './signin.vue'

async function mount(data: SigninPage, signedIn = false) {
  vi.stubGlobal('useState', () => ({ value: signedIn }))
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useRequestURL', () => new URL('https://sync.example.org/signin'))
  vi.stubGlobal('useRequestEvent', () => undefined)
  vi.stubGlobal('usePageData', async () => data)
  const root = mountBrowser(asyncPage(Signin))
  await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
  return root
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('closed registration explains eligibility and lets returning users sign in', async () => {
  const root = await mount({ target: '/settings', closed: true })
  expect(root.innerText).toContain('Sign-ups are closed')
  expect(root.querySelector('#handle')).toBeVisible()
})

test('a refused sign-in allows another account to retry the same setup', async () => {
  const root = await mount({ target: '/connect', closed: true, error: 'closed' })
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('allow your DID')
  expect(root.querySelector('#handle')).toBeVisible()
  expect(root.querySelector('input[name="return"]')).toHaveAttribute('value', '/connect')
})

test('dashboard sign-in offers a way back without skipping reauthentication', async () => {
  const root = await mount({ target: '/settings' }, true)
  expect(root.querySelector('a[href="/settings"]')).toBeVisible()
  expect(root.querySelector('input[name="return"]')).toHaveAttribute('value', '/settings')
  expect(root.querySelector('#handle')).toBeVisible()
})

test('an expired sign-in directs users back to Firefox without asking for a handle', async () => {
  const root = await mount({ target: '/connect', error: 'expired' })
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(
    'Restart sign-in from Firefox',
  )
  expect(root.querySelector('form')).toBeNull()
  expect(root.innerText).not.toContain('Enter your Bluesky')
  expect(root.querySelector('a[href="/setup"]')).toBeVisible()
})

test('pair sign-in explains the connection prerequisite and preserves the return path', async () => {
  const root = await mount({ target: '/pair' })
  expect(root.innerText).toContain('Firefox connected on this server')
  expect(root.querySelector('input[name="return"]')).toHaveAttribute('value', '/pair')
  expect(root.querySelector('#handle')).toBeVisible()
  expect(root.innerText).toContain('only on your provider’s site')
})
