import { expect, test } from 'vitest'
import { Store } from '../src/core/store.ts'
import { keys } from '../src/core/keys.ts'
import { authorization, grantStore, oauthClient } from '../src/oauth/client.ts'
import { scope } from '../src/space/personal.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const iss = 'https://auth.example.org'
const browser = 'reset-browser'

// Keep the real SDK's revoke-before-set and cleanup-on-error paths. Only the
// provider is simulated; a callback stub that just saves a grant misses both.
async function fixture() {
  const db = new Store(':memory:')
  const client = await oauthClient(db, 'https://sync.example.org', scope)
  const dpopJwk = db.get(keys.oauthSigningKey)
  db.set(keys.browser(browser), did)
  db.set(keys.at(did), { dpopJwk, tokenSet: { sub: did, iss, access_token: 'old' } })
  db.set(keys.state('reset'), { dpopJwk, iss, verifier: 'fixture' })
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
  return { db, callback, revoked }
}

test('real SDK grant replacement preserves the reset browser, but revocation signs it out', async () => {
  const { db, callback, revoked } = await fixture()
  try {
    await authorization.run({ did, browser }, callback)
    expect(revoked).toEqual(['old'])
    expect(db.get(keys.at(did)).tokenSet.access_token).toBe('new')
    expect(db.get(keys.browser(browser))).toBe(did)
    await grantStore(db).del(did)
    expect(db.get(keys.browser(browser))).toBeUndefined()
  } finally {
    db.db.close()
  }
})

test('a different account returned during reset retains its original grant and browsers', async () => {
  const { db, callback, revoked } = await fixture()
  try {
    db.set(keys.browser('other'), 'did:plc:other')
    await expect(
      authorization.run({ did: 'did:plc:other', browser: 'other' }, callback),
    ).rejects.toThrow()
    expect(revoked).not.toContain('old')
    expect(revoked).toContain('new')
    expect(db.get(keys.at(did)).tokenSet.access_token).toBe('old')
    expect(db.get(keys.browser(browser))).toBe(did)
  } finally {
    db.db.close()
  }
})

test('a stale sign-in cannot revoke a newer post-reset grant', async () => {
  const { db, callback, revoked } = await fixture()
  try {
    db.set(keys.resetAt(did), 100)
    await expect(authorization.run({ started: 99 }, callback)).rejects.toThrow()
    expect(revoked).not.toContain('old')
    expect(db.get(keys.at(did)).tokenSet.access_token).toBe('old')
  } finally {
    db.db.close()
  }
})
