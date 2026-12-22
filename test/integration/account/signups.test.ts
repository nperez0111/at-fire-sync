import { expect, test, vi } from 'vitest'
import { signinStatus } from '../../../shared/auth.ts'
import { revokeAccount } from '../../../src/account/revoke.ts'
import { canSignIn, signupPolicy, type SignupPolicy } from '../../../src/account/signups.ts'
import type { Service } from '../../../src/app/service.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { grantStore } from '../../../src/oauth/client.ts'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://sync.example.org'
const closed = new Set<string>()

test('only closed registration accepts an allowlist, and only by DID', () => {
  expect(signupPolicy({})).toBeNull()
  expect(signupPolicy({ SIGNUPS: 'closed' })).toEqual(closed)
  expect(signupPolicy({ SIGNUPS: 'closed', SIGNUPS_ALLOW: `${did}, did:web:example.org` })).toEqual(
    new Set([did, 'did:web:example.org']),
  )
  expect(() => signupPolicy({ SIGNUPS: 'close' })).toThrow()
  expect(() => signupPolicy({ SIGNUPS_ALLOW: did })).toThrow()
  expect(() => signupPolicy({ SIGNUPS: 'closed', SIGNUPS_ALLOW: 'alice.example.org' })).toThrow()
})

async function login(db: Store, signups: SignupPolicy, target = '/settings') {
  const grants = grantStore(db)
  const oauth = {
    async callback() {
      await grants.set(did, { token: 'fixture' })
      return { session: { did } }
    },
  } as unknown as Service['oauth']
  const getRemote = vi.fn()
  const app = testApp(db, origin, { oauth, signups, getRemote })
  await db.set(keys.state('state'), { appState: 'flow' })
  await db.set(keys.loginFlow(hash('flow')), { started: Date.now(), target })
  const response = await app.request('/callback?state=state', {
    headers: { cookie: '__Host-flow=flow' },
  })
  expect(getRemote).not.toHaveBeenCalled()
  expect(response.status).toBe(303)
  return { app, headers: response.headers }
}

test('a refused callback keeps the retry destination without saving a grant or session', async () => {
  const db = new Store(':memory:')
  try {
    const { app, headers } = await login(db, new Set(['did:web:other.example']), '/pair')
    expect(await db.get(keys.at(did))).toBeUndefined()
    expect(headers.get('set-cookie')).not.toContain('__Host-session')
    const cookie = headers.get('set-cookie')!.split(';')[0]
    const page = await app.request('/api' + headers.get('location'), { headers: { cookie } })
    const model = await page.json()
    expect(model).toMatchObject({ target: '/pair', closed: true, error: 'closed' })
    expect(signinStatus(model.error)).toBe(403)
    expect(await (await app.request('/api/signin')).json()).toEqual({
      target: '/settings',
      closed: true,
    })
  } finally {
    await db.close()
  }
})

test('refusing an unfinished account preserves its previous grant', async () => {
  const db = new Store(':memory:')
  try {
    const previous = { token: 'previous' }
    await db.set(keys.at(did), previous)
    const { headers } = await login(db, closed)
    expect(headers.get('set-cookie')).not.toContain('__Host-session')
    expect(await db.get(keys.at(did))).toEqual(previous)
  } finally {
    await db.close()
  }
})

test('open and invited sign-ins alone do not confer permanent access', async () => {
  const db = new Store(':memory:')
  try {
    for (const policy of [null, new Set([did])]) {
      const { headers } = await login(db, policy)
      expect(headers.get('set-cookie')).toContain('__Host-session=')
      expect(await canSignIn(db, closed, did)).toBe(false)
    }
  } finally {
    await db.close()
  }
})

test('setup survives closure and reset, but account deletion ends access', async () => {
  const db = new Store(':memory:')
  try {
    await createLink(db, did, origin, '1700000000000-' + 'a'.repeat(22), hash('proof'))
    expect((await login(db, closed)).headers.get('location')).toBe('/settings')
    await revokeAccount(db, did, 'pending')
    expect(await canSignIn(db, closed, did)).toBe(true)
    await revokeAccount(db, did, 'reset')
    await db.del(keys.resetAt(did))
    expect((await login(db, closed)).headers.get('location')).toBe('/settings')
    await revokeAccount(db, did, 'delete')
    expect(await canSignIn(db, closed, did)).toBe(false)
  } finally {
    await db.close()
  }
})

test('an unfinished browser session cannot resume setup after closure', async () => {
  const db = new Store(':memory:')
  try {
    const cookie = await browserCookie(db, did)
    const headers = pageHeaders(origin, did, cookie)
    const getRemote = vi.fn()
    const app = testApp(db, origin, { signups: closed, getRemote })
    const page = await app.request('/api/connect', { headers })
    expect(await page.json()).toEqual({ redirect: '/signin?returnTo=/connect' })
    expect(page.headers.get('set-cookie')).toBeNull()
    await db.set(keys.setupDraft(hash('fixture')), hash('draft'))
    await db.set(keys.login(hash('transaction')), { did, browser: hash('fixture') })
    const body = JSON.stringify({
      transaction: 'transaction',
      kid: '1700000000000-' + 'a'.repeat(22),
      proof: hash('proof'),
      challenge: hash('challenge'),
      jwe: 'fixture',
    })
    for (const path of ['/api/connect', '/begin', '/finish'])
      expect((await app.request(path, { method: 'POST', headers, body })).status).toBe(403)
    expect(getRemote).not.toHaveBeenCalled()
    expect(await db.get(keys.link(did))).toBeUndefined()
  } finally {
    await db.close()
  }
})
