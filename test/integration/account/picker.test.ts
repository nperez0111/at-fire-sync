import { exportJWK, generateKeyPair } from 'jose'
import { expect, test } from 'vitest'
import { signinStatus } from '../../../shared/auth.ts'
import type { Service } from '../../../src/app/service.ts'
import { hash, random } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { androidClient } from '../../../src/firefox/identity.ts'
import { browserCookie, testApp } from '../../support/app.ts'

const origin = 'https://sync.example.org'
const provider = 'https://provider.example.org/authorize'
const did = 'did:plc:abcdefghijklmnopqrstuvwx'

test.each([
  [undefined, 200, null],
  ['handle', 400, null],
  ['denied', 403, null],
  ['expired', 403, null],
  ['provider', 503, '10'],
  ['unavailable', 503, '10'],
] as const)('sign-in %s reports HTTP %i in the document and response', (error, expected, retry) => {
  const response = { status: 200, headers: new Headers() }
  expect(signinStatus(error, response)).toBe(expected)
  expect(response.status).toBe(expected)
  expect(response.headers.get('retry-after')).toBe(retry)
  expect(signinStatus(error)).toBe(expected)
})

function fixture() {
  const db = new Store(':memory:')
  const app = testApp(db, origin, {
    oauth: { authorize: async () => new URL(provider) } as unknown as Service['oauth'],
    getRemote: async () => {
      throw Error('private upstream details')
    },
  })

  async function open(cookie = '') {
    const { publicKey } = await generateKeyPair('ECDH-ES')
    const params = new URLSearchParams({
      client_id: androidClient,
      context: 'oauth_webchannel_v1',
      response_type: 'code',
      state: random(),
      code_challenge_method: 'S256',
      code_challenge: hash(random()),
      access_type: 'offline',
      keys_jwk: Buffer.from(JSON.stringify(await exportJWK(publicKey))).toString('base64url'),
    })
    const response = await app.request('/authorization?' + params, { headers: { cookie } })
    expect(response.status).toBe(303)
    const location = response.headers.get('location')!
    expect(location).toMatch(/^\/signin\?picker=[\w-]+$/)
    const picker = new URL(location, origin).searchParams.get('picker')!
    const browser = response.headers.get('set-cookie')!.split(';')[0]
    const page = async () =>
      (await app.request('/api' + location, { headers: { cookie: browser } })).json()
    expect(await page()).toEqual({ picker, target: '/connect' })
    const submit = (cookie = browser) =>
      app.request('/login', {
        method: 'POST',
        headers: { origin, cookie, accept: 'text/html' },
        body: new URLSearchParams({ picker, handle: 'alice.example.org' }),
      })
    return { browser, page, submit }
  }
  return { db, app, open }
}

async function expectRestart(response: Response) {
  expect(response.status).toBe(403)
  expect(response.headers.has('location')).toBe(false)
  expect(response.headers.has('set-cookie')).toBe(false)
  expect(await response.text()).toContain('Restart sign-in from Firefox')
}

test('only one submission can authorize a native picker, even across concurrent tabs', async () => {
  const { db, open } = fixture()
  try {
    const picker = await open()
    const responses = await Promise.all([picker.submit(), picker.submit()])
    const [success, stale] = responses.sort((a, b) => a.status - b.status)
    expect(success.status).toBe(303)
    expect(success.headers.get('location')).toBe(provider)
    expect(success.headers.getSetCookie()).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^__Host-flow=/),
        expect.stringMatching(/^__Host-picker=;.*Max-Age=0/i),
      ]),
    )
    await expectRestart(stale)
    expect(await picker.page()).toMatchObject({ error: 'expired' })
    await expectRestart(await picker.submit())
  } finally {
    await db.close()
  }
})

test('expired and superseded forms require restarting from Firefox without losing the newest picker', async () => {
  const { db, open } = fixture()
  try {
    const old = await open()
    await expectRestart(await old.submit(''))
    const latest = await open(old.browser)
    await expectRestart(await old.submit(latest.browser))
    await expectRestart(await old.submit())
    expect((await latest.submit()).headers.get('location')).toBe(provider)
  } finally {
    await db.close()
  }
})

test('logout clears both cookies and revokes even a saved copy of the pending picker', async () => {
  const { db, app, open } = fixture()
  try {
    const cookie = await browserCookie(db, did)
    const picker = await open(cookie)
    const logout = await app.request('/settings/logout', {
      method: 'POST',
      headers: { origin, cookie: cookie + '; ' + picker.browser },
    })
    expect(logout.status).toBe(303)
    for (const name of ['session', 'picker']) {
      expect(logout.headers.getSetCookie()).toContainEqual(
        expect.stringMatching(new RegExp(`^__Host-${name}=;.*Max-Age=0`, 'i')),
      )
    }
    expect(await picker.page()).toMatchObject({ error: 'expired' })
    await expectRestart(await picker.submit())
  } finally {
    await db.close()
  }
})

test('an unavailable provider gives the connect renderer a 503 without setup credentials', async () => {
  const { db, app } = fixture()
  try {
    const cookie = await browserCookie(db, did)
    const model = await app.request('/api/connect', { headers: { cookie } })
    expect(await model.json()).toEqual({ unavailable: true, status: 503 })
  } finally {
    await db.close()
  }
})
