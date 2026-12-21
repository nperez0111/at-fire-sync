import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h, Suspense } from 'vue'
import { post } from '../../../src/client/form.js'
import PairPage from '../../pages/pair/index.vue'
import Screen from './Screen.vue'
import '../../assets/css/base.css'

vi.mock('../../../src/client/form.js', () => ({ post: vi.fn() }))
vi.mock('../../../src/client/session.js', () => ({
  recalled: async () => `1234567890123-${'a'.repeat(86)}`,
}))
vi.mock('../../../src/client/keys.js', () => ({
  derive: async () => ({}),
  encrypt: async () => 'encrypted',
}))
vi.mock('../../../src/client/webchannel.js', () => ({
  firefox: async () => ({ ok: true }),
  deliver: async () => {},
}))
vi.mock('./fragment', () => ({ takePairing: () => ({ id: 'id', key: 'key' }) }))
vi.mock('./qr', () => ({ comparisonNumber: async () => '012345', drawQR: vi.fn() }))

const root = document.createElement('div')
let app: ReturnType<typeof createApp>
let synced = false
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const action = () => root.querySelector<HTMLButtonElement>('#qr-action')!

beforeEach(() => {
  vi.useFakeTimers()
  document.body.append(root)
  synced = false
  vi.mocked(post).mockImplementation(async (path) => {
    switch (path) {
      case '/pair/start':
        return { remaining: 120, key: 'key', id: 'id' }
      case '/pair/status':
        return { remaining: 120, mobile: {} }
      case '/pair/join':
        return { ticket: 'ticket', name: 'alice.example', mobile: {} }
      case '/pair/receive':
      case '/pair/approve':
        return { code: 'code', receipt: 'receipt' }
      case '/pair/transfer':
        return { synced }
      default:
        throw Error('Unexpected request')
    }
  })
})

afterEach(() => {
  app.unmount()
  root.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

async function mount(phone = false) {
  app = createApp(Screen, { phone, origin: 'https://sync.example.org' })
  app.mount(root)
  await advance()
}

function expectManualSetup() {
  expect(root.querySelector('a[href="/setup/ios#ios-signin"]')).toBeVisible()
  expect(root.querySelector('a[href="/setup/android#android-signin"]')).toBeVisible()
}

async function mountUnlinked(origin: string) {
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { origin } }))
  vi.stubGlobal('usePageData', async () => ({ linked: false }))
  app = createApp({ render: () => h(Suspense, null, { default: () => h(PairPage) }) })
  app.mount(root)
  await advance()
}

test('pairing requires a local connection even when a recovery key exists elsewhere', async () => {
  await mountUnlinked('https://sync.example.org/')
  expect(Array.from(root.querySelectorAll('code'), (node) => node.textContent)).toEqual([
    'https://sync.example.org/setup',
    'https://sync.example.org',
    'https://sync.example.org/pair',
  ])
  expect(root.querySelector('button[aria-describedby="pair-server"]')).toBeVisible()
  expect(root.querySelector('a[href="/pair"]')).toBeNull()
  expect(root.innerText).toContain('on your original Sync server')
  expect(root.innerText).toContain('Use your existing recovery key if prompted')
  expect(root.innerText).toContain('After Firefox connects')
  expect(root.querySelector('a[href="/connect"]')).toBeNull()
  expect(root.querySelector('a[href="/setup#signin"]')).toHaveTextContent(
    'See how to sign in from Firefox’s Sync settings',
  )
  expect(post).not.toHaveBeenCalled()
  expect(root.querySelector('a[href="/setup"]')).toHaveTextContent('Open desktop setup guide')
  expect(root.querySelector('a[href="/setup/ios"]')).toBeVisible()
  expect(root.querySelector('a[href="/setup/android"]')).toBeVisible()
  expect(root.querySelector('#qr-image')).toBeNull()
})

test('narrow pairing instructions keep the server card in bounds and paths intact', async () => {
  await mountUnlinked('https://at-fire-sync.longexample.com/')
  vi.useRealTimers()
  const { innerWidth, innerHeight } = window
  try {
    for (const width of [320, 360]) {
      await page.viewport(width, 740)
      const sheet = root.querySelector('.sheet')!.getBoundingClientRect()
      const card = root.querySelector('#pair-server')!.parentElement!.getBoundingClientRect()
      expect(card.left).toBeGreaterThanOrEqual(sheet.left)
      expect(card.right).toBeLessThanOrEqual(sheet.right)
      expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
      const addresses = root.querySelectorAll('section > code')
      expect(addresses).toHaveLength(2)
      addresses.forEach((address, index) => {
        const parts = address.querySelectorAll('span')
        expect(Array.from(parts, (part) => part.textContent)).toEqual([
          'https://',
          'at-fire-sync.',
          'longexample.com',
          index ? '/pair' : '/setup',
        ])
        for (const part of parts) {
          const lineHeight = parseFloat(getComputedStyle(part).lineHeight)
          expect(part.offsetHeight).toBeLessThanOrEqual(Math.ceil(lineHeight))
        }
      })
    }
  } finally {
    await page.viewport(innerWidth, innerHeight)
  }
})

test('computer separates comparison, approval and the first confirmed Sync activity', async () => {
  await mount()
  const guide = root.querySelector('a[href="/setup#add"]')
  expect(guide).toBeVisible()
  expect(guide).toHaveTextContent('Set up your phone first ↗(opens in a new tab)')
  expect(guide).toHaveAttribute('target', '_blank')
  expect(root.innerText).toContain('custom account server')
  expect(root.querySelector('code')).toHaveTextContent('https://sync.example.org')
  expect(root.innerText).toContain('Ready to Scan on iOS')
  expect(root.querySelector('[role=timer]')?.closest('[aria-live]')).toBeNull()
  expect(root.querySelector('[role=timer]')).toHaveTextContent('2:00')
  await advance(1000)
  expect(root.innerText).toContain('Compare the numbers')
  expect(root.innerText).toContain('012345')
  expect(root.querySelector('a[href="/pair"]')).toHaveTextContent('Cancel pairing and start over')
  expect(action()).toHaveTextContent('Numbers match — approve')
  action().click()
  await advance(2000)
  expect(root.innerText).toContain('Approved!')
  expect(root.innerText).toContain('Finish signing in on your phone')
  expect(root.innerText).not.toContain('012345')
  expect(root.innerText).not.toContain('started syncing')
  synced = true
  await advance(2000)
  expect(root.innerText).toContain('You’re in orbit!')
  expect(root.innerText).toContain('Your new device has started syncing.')
  expect(root.innerText).not.toContain('first sync is complete')
  expect(root.querySelector('a[href="/settings#devices"]')).toBeVisible()
})

test('phone needs approval and an explicit finish before waiting for Sync', async () => {
  await mount(true)
  expect(root.querySelector('a[href="/setup#add"]')).toHaveTextContent('Pairing guide')
  expect(root.querySelector('a[target="_blank"]')).toBeNull()
  action().click()
  await advance()
  expect(root.innerText).toContain('Approve on your computer')
  expect(root.querySelector('a[href="/setup#add"]')).toHaveTextContent('Cancel pairing')
  expect(root.innerText).toContain('012345')
  expect(root.querySelector('#qr-action')).toBeNull()
  await advance(1000)
  expect(root.innerText).toContain('alice.example')
  expect(action()).toHaveTextContent('Finish signing in')
  action().click()
  await advance(2000)
  expect(root.innerText).toContain('Waiting for Sync')
  expect(root.innerText).not.toContain('in orbit')
  synced = true
  await advance(2000)
  expect(root.innerText).toContain('Your new device has started syncing.')
  expect(root.innerText).toContain('You can close this tab.')
})

test('an unconfirmed transfer offers Sync Now, restart and manual sign-in', async () => {
  await mount()
  await advance(1000)
  action().click()
  await advance(180000)
  expect(root.innerText).toContain('couldn’t confirm that Sync started')
  expect(root.innerText).toContain('Sync Now')
  expect(root.innerText).not.toContain('in orbit')
  expect(root.querySelector('a[href="/pair"]')).toBeVisible()
  expectManualSetup()
})

test('expired comparison removes the number and approval action but keeps manual setup', async () => {
  await mount()
  await advance(121000)
  expect(root.innerText).toContain('Pairing expired')
  expect(root.innerText).not.toContain('012345')
  expect(root.querySelector('#qr-action')).toBeNull()
  expectManualSetup()
})

test('a failed phone join directs the user back to the computer or manual setup', async () => {
  vi.mocked(post).mockRejectedValueOnce(Error('Pairing expired.'))
  await mount(true)
  action().click()
  await advance()
  expect(root.querySelector('output')).toHaveTextContent('Pairing expired.')
  expect(root.innerText).toContain('Start over on your computer')
  expectManualSetup()
})
