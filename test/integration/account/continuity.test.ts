import { expect, test } from 'vitest'
import { revokeBrowsers } from '../../../src/account/revoke.ts'
import type { Service } from '../../../src/app/service.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { browserCookie, testApp } from '../../support/app.ts'
import { space } from '../../support/space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://sync.example.org'

function fixture(db: Store) {
  let owner = did
  let duringCallback: (() => Promise<void>) | undefined
  const oauth = {
    async callback() {
      await duringCallback?.()
      return { session: { did: owner } }
    },
  } as unknown as Service['oauth']
  const remote = space(did, kid)
  const app = testApp(db, origin, { oauth, getRemote: async () => remote.call })
  return {
    spaceTrust(cookie: string, binding: string, trustBinding?: string) {
      return app.request('/api/bookmarks/space-trust', {
        method: 'POST',
        headers: {
          cookie,
          origin,
          'x-account-binding': binding,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ keyId: kid, trustBinding }),
      })
    },
    async login(cookie: string, account = did, interrupt?: () => Promise<void>) {
      owner = account
      duringCallback = interrupt
      await db.set(keys.state('fixture'), { appState: 'flow' })
      await db.set(keys.loginFlow(hash('flow')), { started: Date.now(), target: '/bookmarks' })
      const response = await app.request('/callback?state=fixture', {
        headers: { cookie: cookie + '; __Host-flow=flow' },
      })
      expect(response.status).toBe(303)
      return response.headers.get('set-cookie')!.split(';')[0]
    },
    async page(cookie: string) {
      return (await app.request('/api/bookmarks', { headers: { cookie } })).json()
    },
    probe(cookie: string, binding: string, trust: string) {
      return app.request('/api/bookmarks/session', {
        headers: { cookie, 'x-account-binding': binding, 'x-trust-binding': trust },
      })
    },
    async logout(cookie: string) {
      const response = await app.request('/settings/logout', {
        method: 'POST',
        headers: { cookie, origin },
      })
      expect(response.status).toBe(303)
    },
  }
}

async function expectStale(response: Response) {
  expect(response.status).toBe(403)
  expect(response.headers.get('X-AT-Sync-Error')).toBe('stale_session')
  expect(await response.json()).toEqual({ code: 'stale_session' })
}

test('OAuth rotates page authority while preserving the original saved-key scope across logins', async () => {
  const db = new Store(':memory:')
  try {
    const { login, page, probe } = fixture(db)
    await createLink(db, did, origin, kid, hash('proof'))
    let cookie = await browserCookie(db, did)
    const first = await page(cookie)
    expect(first.continuityBinding).toBe(first.binding)
    expect(first.trustBinding).toBeTruthy()
    for (let i = 0; i < 2; i++) {
      const previous = await page(cookie)
      const next = await login(cookie)
      const current = await page(next)
      expect(current.binding).not.toBe(previous.binding)
      expect(current.continuityBinding).toBe(first.binding)
      expect(current.trustBinding).toBe(first.trustBinding)
      await expectStale(await probe(cookie, previous.binding, first.trustBinding))
      await expectStale(await probe(next, previous.binding, first.trustBinding))
      await expectStale(await probe(next, first.binding, first.trustBinding))
      expect((await probe(next, current.binding, first.trustBinding)).status).toBe(204)
      cookie = next
    }
    await createLink(db, did, origin, kid, hash('proof'))
    const replaced = await page(cookie)
    expect(replaced.trustBinding).not.toBe(first.trustBinding)
    const revoked = await probe(cookie, replaced.binding, first.trustBinding)
    expect(revoked.status).toBe(403)
    expect(revoked.headers.get('X-AT-Sync-Error')).not.toBe('stale_session')
  } finally {
    await db.close()
  }
})

test('unlinked Space trust survives OAuth only with fresh page authority', async () => {
  const db = new Store(':memory:')
  try {
    const { login, page, spaceTrust } = fixture(db)
    const cookie = await browserCookie(db, did)
    const first = await page(cookie)
    const saved = await (await spaceTrust(cookie, first.binding)).json()
    expect(saved.trustBinding).toBeTruthy()
    const next = await login(cookie)
    const current = await page(next)
    expect(current.continuityBinding).toBe(first.binding)
    await expectStale(await spaceTrust(next, first.binding, saved.trustBinding))
    await expectStale(await spaceTrust(cookie, first.binding, saved.trustBinding))
    const response = await spaceTrust(next, current.binding, saved.trustBinding)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(saved)
  } finally {
    await db.close()
  }
})

test.each(['logout', 'switch', 'revocation', 'expiry'])(
  'OAuth cannot recover saved access after %s',
  async (reason) => {
    const db = new Store(':memory:')
    try {
      const { login, page, probe, logout } = fixture(db)
      await createLink(db, did, origin, kid, hash('proof'))
      let cookie = await login(await browserCookie(db, did))
      const before = await page(cookie)
      if (reason === 'switch') cookie = await login(cookie, 'did:plc:other')
      if (reason === 'logout') await logout(cookie)
      const next = await login(cookie, did, async () => {
        if (reason === 'revocation') await revokeBrowsers(db, did)
        if (reason === 'expiry') await db.set(keys.browser(hash(cookie.split('=')[1])), did, 0)
      })
      const fresh = await page(next)
      expect(fresh.continuityBinding).toBe(fresh.binding)
      expect(fresh.continuityBinding).not.toBe(before.continuityBinding)
      expect((await probe(next, fresh.binding, before.trustBinding)).status).toBe(403)
      expect((await probe(next, fresh.binding, fresh.trustBinding)).status).toBe(204)
    } finally {
      await db.close()
    }
  },
)
