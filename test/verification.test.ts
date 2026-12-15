import { expect, test, vi } from 'vitest'
import { browserCookie, testApp } from './app.ts'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { createLink } from '../src/firefox/link.ts'

test('verify saved backup offline against the linked account without revealing the verifier', async () => {
  const db = new Store(':memory:')
  const origin = 'https://sync.example.org',
    did = 'did:plc:test'
  const app = testApp(db, origin)
  const secret = Buffer.alloc(64, 43).toString('base64url')
  const prefix = '1711000000000-'
  // @ts-expect-error Browser entrypoint is plain JS.
  const { derive } = await import('../src/client/keys.js')
  const { kid, proof } = await derive(['', prefix.slice(0, -1), secret])
  const link = await createLink(db, did, origin, kid, proof)
  const path = '/settings/recovery'
  const intro = await (await app.request(path)).text()
  expect(intro).toContain('Sign in to manage your account')
  expect(intro).not.toMatch(/data-checksum|data-account-binding|verify\.js/)
  const page = await (
    await app.request(path, { headers: { cookie: await browserCookie(db, did) } })
  ).text()
  for (const token of [proof, hash(proof), secret, link.secret]) expect(page).not.toContain(token)
  const listeners: Record<string, () => Promise<void>> = {}
  const input = {
    value: '',
    textContent: '',
    dataset: {
      checksum: page.match(/data-checksum="([^"]+)"/)?.[1],
      accountBinding: page.match(/data-account-binding="([^"]+)"/)![1],
    },
    addEventListener: (type: string, fn: () => Promise<void>) => (listeners[type] = fn),
  }
  vi.stubGlobal('document', { querySelector: () => input })
  vi.stubGlobal('addEventListener', vi.fn())
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  try {
    // @ts-expect-error Browser entrypoint is plain JS.
    await import('../src/client/verify.js')
    // The passkey panel probes for a wrapped key before any user input.
    expect(request).toHaveBeenCalledExactlyOnceWith(
      '/passkey/load',
      expect.objectContaining({
        method: 'POST',
        body: '{}',
        headers: expect.objectContaining({ 'x-account-binding': input.dataset.accountBinding }),
      }),
    )
    request.mockClear()
    input.value = prefix + secret
    await listeners.click()
    expect(input.textContent).toContain('key matches')
    expect(input.value).toBe('')
    input.value = '1711000000001-' + secret
    await listeners.click()
    expect(input.textContent).toContain('doesn’t match')
    expect(request).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    await db.close()
  }
})
