import { expect, test } from 'vitest'
import { AuthMethodUnsatisfiableError } from '@atproto/oauth-client-node'
import { Store } from '../../../src/core/store.ts'
import { keys } from '../../../src/core/keys.ts'
import { authorization, oauthClient } from '../../../src/oauth/client.ts'
import { scope } from '../../../src/space/personal.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const iss = 'https://auth.example.org'
const browser = 'reset-browser'

// Keep the real SDK's revoke-before-set and cleanup-on-error paths. Only the
// provider is simulated; a callback stub that just saves a grant misses both.
async function fixture() {
  const db = new Store(':memory:')
  const client = await oauthClient(db, 'https://sync.example.org', scope)
  const dpopJwk = await db.get(keys.oauthSigningKey)
  await db.set(keys.browser(browser), did)
  await db.set(keys.at(did), { dpopJwk, tokenSet: { sub: did, iss, access_token: 'old' } })
  await db.set(keys.state('reset'), { dpopJwk, iss, verifier: 'fixture' })
  const revoked: string[] = []
  const server = {
    issuer: iss,
    clientMetadata: client.clientMetadata,
    serverMetadata: {},
    exchangeCode: async () => ({ sub: did, iss, access_token: 'new' }),
    revoke: async (token: string) => revoked.push(token),
  }
  Object.assign(Reflect.get(client, 'serverFactory'), {
    fromIssuer: async (_issuer: string, _method: unknown, dpopKey: unknown) => ({
      ...server,
      dpopKey,
    }),
  })
  const callback = () => client.callback(new URLSearchParams({ state: 'reset', code: 'code', iss }))
  return { db, client, callback, revoked }
}

test('real SDK grant replacement preserves the reset browser, but revocation signs it out', async () => {
  const { db, client, callback, revoked } = await fixture()
  try {
    await authorization.run({ did, browser }, callback)
    expect(revoked).toEqual(['old'])
    expect((await db.get(keys.at(did))).tokenSet.access_token).toBe('new')
    expect(await db.get(keys.browser(browser))).toBe(did)
    await client.revoke(did)
    expect(await db.get(keys.browser(browser))).toBeUndefined()
  } finally {
    await db.close()
  }
})

test('a late restore failure cannot delete another client’s replacement', async () => {
  const { db, callback } = await fixture()
  try {
    const replica = await oauthClient(db, 'https://sync.example.org', scope)
    Object.assign(Reflect.get(replica, 'serverFactory'), {
      async fromIssuer() {
        await authorization.run({ did, browser }, callback)
        throw new AuthMethodUnsatisfiableError()
      },
    })
    await expect(replica.restore(did)).rejects.toThrow(AuthMethodUnsatisfiableError)
    expect((await db.get(keys.at(did))).tokenSet.access_token).toBe('new')
    expect(await db.get(keys.browser(browser))).toBe(did)
  } finally {
    await db.close()
  }
})

test('a session restored before replacement cannot use or revoke the new credentials', async () => {
  const { db, client, callback, revoked } = await fixture()
  try {
    const old = await client.restore(did)
    await authorization.run({ did, browser }, callback)
    await expect(old.signOut()).rejects.toThrow()
    expect(revoked).toEqual(['old'])
    expect((await db.get(keys.at(did))).tokenSet.access_token).toBe('new')
    expect(await db.get(keys.browser(browser))).toBe(did)
  } finally {
    await db.close()
  }
})

test.each(['current', 'replacement', 'refresh'])(
  'late retry 401 with %s grant',
  async (scenario) => {
    const { db, callback } = await fixture()
    try {
      const replica = await oauthClient(db, 'https://sync.example.org', scope)
      const grant = await db.get(keys.at(did))
      Object.assign(grant.tokenSet, { aud: iss, refresh_token: 'refresh' })
      await db.set(keys.at(did), grant)
      let refreshes = 0
      Object.assign(Reflect.get(replica, 'serverFactory'), {
        fromIssuer: async (_iss: string, _method: unknown, dpopKey: unknown) => ({
          dpopKey,
          serverMetadata: {},
          refresh: async () => ({ ...grant.tokenSet, access_token: `refresh-${++refreshes}` }),
        }),
      })
      const session = await replica.restore(did)
      let requests = 0
      Object.assign(session, {
        async dpopFetch() {
          if (++requests === 2) {
            if (scenario === 'replacement') await authorization.run({ did, browser }, callback)
            if (scenario === 'refresh') await replica.restore(did, true)
          }
          return new Response(null, {
            status: 401,
            headers: { 'WWW-Authenticate': 'DPoP error="invalid_token"' },
          })
        },
      })
      expect((await session.fetchHandler('/test')).status).toBe(401)
      expect(requests).toBe(2)
      const current = await db.get(keys.at(did))
      if (scenario === 'current') {
        expect(current).toBeUndefined()
        expect(await db.get(keys.browser(browser))).toBeUndefined()
      } else {
        expect(current.tokenSet.access_token).toBe(scenario === 'replacement' ? 'new' : 'refresh-2')
        expect(await db.get(keys.browser(browser))).toBe(did)
      }
    } finally {
      await db.close()
    }
  },
)

test('a different account returned during reset retains its original grant and browsers', async () => {
  const { db, callback, revoked } = await fixture()
  try {
    await db.set(keys.browser('other'), 'did:plc:other')
    await expect(
      authorization.run({ did: 'did:plc:other', browser: 'other' }, callback),
    ).rejects.toThrow()
    expect(revoked).not.toContain('old')
    expect(revoked).toContain('new')
    expect((await db.get(keys.at(did))).tokenSet.access_token).toBe('old')
    expect(await db.get(keys.browser(browser))).toBe(did)
  } finally {
    await db.close()
  }
})

test('a stale sign-in cannot revoke a newer post-reset grant', async () => {
  const { db, callback, revoked } = await fixture()
  try {
    await db.set(keys.resetAt(did), 100)
    await expect(authorization.run({ started: 99 }, callback)).rejects.toThrow()
    expect(revoked).not.toContain('old')
    expect((await db.get(keys.at(did))).tokenSet.access_token).toBe('old')
  } finally {
    await db.close()
  }
})
