import { expect, test, vi } from 'vitest'
import { browserCookie, pageHeaders, testApp } from './app.ts'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { createLink } from '../src/firefox/link.ts'
// @ts-expect-error Browser component is plain JSX.
import { validateKey } from '../src/client/passkey-panel.jsx'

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
  const cookie = await browserCookie(db, did)
  const page = await (await app.request(path, { headers: { cookie } })).text()
  for (const token of [proof, hash(proof), secret, link.secret]) expect(page).not.toContain(token)
  const checksum = page.match(/data-checksum="([^"]+)"/)![1]
  const binding = page.match(/data-account-binding="([^"]+)"/)![1]
  expect(binding).toBe(pageHeaders(origin, did, cookie)['x-account-binding'])
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  try {
    await expect(validateKey(prefix + secret, checksum)).resolves.toEqual({ kid, proof })
    await expect(validateKey('1711000000001-' + secret, checksum)).rejects.toThrow('doesn’t match')
    await expect(validateKey(secret, checksum)).rejects.toThrow('full recovery key')
    expect(request).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    await db.close()
  }
})
