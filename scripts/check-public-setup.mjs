import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const origin = 'https://at-fire-sync.nickthesick.com'
const url = `${origin}/setup`
const browser = await chromium.launch({
  // Use the hosted runner's Chrome; local checks reuse the browser test install.
  channel: process.env.GITHUB_ACTIONS ? 'chrome' : undefined,
  chromiumSandbox: true,
  timeout: 10_000,
})
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(15_000)
  await page.route('**/*', (route) => {
    const request = route.request()
    if (request.method() === 'GET' && new URL(request.url()).origin === origin)
      return route.continue()
    return route.abort()
  })

  // Server-rendered instructions remain visible even when the entry module crashes.
  const failed = new Promise((_, reject) => {
    page.once('pageerror', () => reject(new Error('Uncaught error during public /setup startup')))
  })
  async function check() {
    const response = await page.goto(url)
    assert.ok(response?.status() === 200 && page.url() === url, 'Expected a direct /setup response')
    await page
      .getByRole('button', { name: /^Copy / })
      .first()
      .waitFor({ state: 'visible' })
  }
  await Promise.race([check(), failed])
  console.log('Public /setup mounted its Copy controls.')
} finally {
  await browser.close()
}
