import { expect, test, vi } from 'vitest'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'
import { hash } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { validateKey } from '../../../src/client/verify.ts'
import { derive } from '../../../src/client/keys.js'

test('verify saved backup offline against the linked account without revealing the verifier', async () => {
  const db = new Store(':memory:')
  const origin = 'https://sync.example.org',
    did = 'did:plc:test'
  const app = testApp(db, origin)
  const secret = Buffer.alloc(64, 43).toString('base64url')
  const prefix = '1711000000000-'
  const { kid, proof } = await derive(['', prefix.slice(0, -1), secret])
  const link = await createLink(db, did, origin, kid, proof)
  const path = '/api/settings/recovery'
  expect(await (await app.request(path)).json()).toEqual({
    redirect: '/signin?returnTo=/settings/recovery',
  })
  const cookie = await browserCookie(db, did)
  const page = await (await app.request(path, { headers: { cookie } })).text()
  for (const token of [proof, hash(proof), secret, link.secret]) expect(page).not.toContain(token)
  const { checksum, binding } = JSON.parse(page)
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
