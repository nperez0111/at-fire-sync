import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { NodeOAuthClient, OAuthCallbackError, OAuthResponseError } from '@atproto/oauth-client-node'
import { test, expect, vi } from 'vitest'
import { testApp } from '../../support/app.ts'
import { oauthClient } from '../../../src/oauth/client.ts'
import { scope } from '../../../src/space/personal.ts'
import { Store } from '../../../src/core/store.ts'
import type { Service } from '../../../src/app/service.ts'

test('login distinguishes missing handles from outages with one lookup per submission', async () => {
  const db = new Store(':memory:')
  const origin = 'https://sync.example.org'
  const lookups: string[] = []
  try {
    const oauth = new NodeOAuthClient({
      clientMetadata: {
        client_id: origin + '/client-metadata.json',
        redirect_uris: [origin + '/callback'],
        scope,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        dpop_bound_access_tokens: true,
      },
      requestLock: (key, fn) => db.locked(key, fn),
      stateStore: db.adapter('state:', 600),
      sessionStore: db.adapter('at:'),
      handleResolver: {
        async resolve(handle) {
          lookups.push(handle)
          if (handle === 'offline.example.org') throw new Error('private upstream details')
          return null
        },
      },
    })
    const app = testApp(db, origin, { oauth })
    const submit = (handle: string, target: string, accept = 'text/html') =>
      app.request('/login', {
        method: 'POST',
        headers: { origin, accept },
        body: `handle=${handle}&return=${target}`,
      })
    async function retry(response: Response) {
      expect(response.status).toBe(303)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const location = response.headers.get('location')!
      expect(location).toMatch(/^\/signin\?picker=[\w-]+$/)
      const set = response.headers.get('set-cookie')!
      expect(set).toMatch(/^__Host-picker=/)
      expect(set).not.toContain('__Host-session')
      const path = '/api' + location
      const expired = await (await app.request(path)).json()
      expect(expired.error).toBe('expired')
      expect(expired).not.toHaveProperty('handle')
      return (await app.request(path, { headers: { cookie: set.split(';')[0] } })).json()
    }
    const embedded = `alice1700000000000-${'a'.repeat(86)}.example`
    const rejected = await retry(await submit(embedded, '/pair'))
    expect(rejected).toMatchObject({ error: 'handle', target: '/pair' })
    expect(rejected).not.toHaveProperty('handle')
    expect(lookups).toEqual([])

    const numeric = '1234567890123-alice.example'
    expect(await retry(await submit(numeric, '/pair'))).toMatchObject({ handle: numeric })
    const missing = await retry(await submit('@Firefox.bookhive.social', '/pair'))
    expect(missing).toMatchObject({
      error: 'handle',
      handle: 'firefox.bookhive.social',
      target: '/pair',
    })
    const failed = await retry(await submit('offline.example.org', 'https://evil.example'))
    expect(failed.error).toBe('provider')
    expect(failed.target).toBe('/connect')
    expect(JSON.stringify(failed)).not.toMatch(/private upstream details|evil\.example/)

    const json = await submit('missing.example.org', '/settings', 'application/json')
    expect(json.status).toBe(400)
    expect(await json.json()).toBe(0)
    expect(lookups).toEqual([
      numeric,
      'firefox.bookhive.social',
      'offline.example.org',
      'missing.example.org',
    ])
  } finally {
    await db.close()
  }
})

test('sign-in explains client rejection and denial without reflecting provider details', async () => {
  const db = new Store(':memory:')
  const origin = 'https://sync.example.org'
  const rejection = new OAuthResponseError(new Response(null, { status: 401 }), {
    error: 'invalid_client',
    error_description: 'private provider details',
  })
  try {
    const oauth = {
      async authorize(handle: string, { state }: { state: string }) {
        if (handle === 'failed.example.org') throw rejection
        await db.set('state:fixture', { appState: state })
        return new URL('https://provider.example.org/authorize')
      },
      callback(params: URLSearchParams) {
        if (params.has('error')) throw new OAuthCallbackError(params)
        throw OAuthCallbackError.from(rejection, params)
      },
    } as unknown as Service['oauth']
    const app = testApp(db, origin, { oauth })
    const accept = 'text/html'
    const login = (handle: string) =>
      app.request('/login', {
        method: 'POST',
        headers: { origin, accept },
        body: `handle=${handle}.example.org`,
      })
    const callback = async (query: string) => {
      const cookie = (await login('user')).headers.get('set-cookie')!.split(';')[0]
      return app.request('/callback?state=fixture&' + query, { headers: { cookie, accept } })
    }
    for (const response of [await login('failed'), await callback('code=private')]) {
      expect(response.status).toBe(503)
      const html = await response.text()
      expect(html).toMatch(/HTTP 503.*HTTP 401.*invalid_client/s)
      expect(html).not.toContain('JWKS')
      expect(html).not.toContain('private')
    }
    const denied = await (await callback('error=access_denied&error_description=private')).text()
    expect(denied).toContain('canceled or denied')
    expect(denied).not.toContain('private')
    const unknown = await (await callback('error=private&error_description=private')).text()
    expect(unknown).toContain('Complete sign-in after redirect')
    expect(unknown).not.toContain('private')
  } finally {
    await db.close()
  }
})

test.each([
  '/settings',
  '/settings/account',
  '/settings/clients',
  '/bookmarks',
  '/zen',
  '/settings/collections/Custom.1',
])('OAuth redirects bind the callback to its browser and preserve %s', async (target) => {
  const db = new Store(':memory:')
  const origin = 'https://sync.example.org'
  let callbacks = 0
  try {
    const oauth = {
      async authorize(_handle: string, { state }: { state: string }) {
        await db.set('state:fixture', { appState: state })
        return new URL('https://provider.example.org/authorize')
      },
      callback() {
        callbacks++
        return { session: { did: 'did:plc:abcdefghijklmnopqrstuvwx' } }
      },
    } as unknown as Service['oauth']
    const app = testApp(db, origin, { oauth })
    const login = await app.request('/login', {
      method: 'POST',
      headers: { origin },
      body: `handle=user.example.org&return=${target}`,
    })
    expect(login.status).toBe(303)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    expect(cookie).toMatch(/^__Host-flow=/)
    const path = '/callback?state=fixture'
    const unmatched = await app.request(path, { headers: { accept: 'text/html' } })
    expect(unmatched.status).toBe(403)
    expect(await unmatched.text()).toContain('sign-in expired')
    const callback = await app.request(path, { headers: { cookie } })
    expect(callback.status).toBe(303)
    expect(callback.headers.get('location')).toBe(target)
    expect(callback.headers.get('set-cookie')).toMatch(/^__Host-session=/)
    expect((await app.request(path, { headers: { cookie } })).status).toBe(403)
    expect(callbacks).toBe(1)
  } finally {
    await db.close()
  }
})

test('confidential AT client exposes only its public signing key and keeps Firefox discovery separate', async () => {
  const dir = mkdtempSync(tmpdir() + '/at-fire-')
  vi.stubEnv('DB_ENCRYPTION_KEY', 'ab'.repeat(32))
  const file = dir + '/service.sqlite'
  let db = new Store(file)
  const origin = 'https://sync.example.org'
  try {
    const oauth = await oauthClient(db, origin, scope)
    const app = testApp(db, origin, { oauth })
    const json = async (path: string) => (await app.request(path)).json()
    expect(await json('/client-metadata.json')).toMatchObject({
      scope,
      token_endpoint_auth_method: 'private_key_jwt',
      jwks_uri: origin + '/jwks.json',
    })
    const keys = await json('/jwks.json')
    expect(keys).toMatchObject({ keys: [{ kid: 'sync-1', alg: 'ES256', crv: 'P-256' }] })
    expect(keys.keys[0]).not.toHaveProperty('d')
    expect(await json('/v1/jwks')).toEqual({ keys: [] })
    expect((await app.request('/login', { method: 'POST', body: 'handle=a.example' })).status).toBe(
      403,
    )
    expect((await app.request('/1.5/1/storage/x', { method: 'POST', body: '[]' })).status).toBe(401)
    expect(db.db.prepare('select v from kv where k=?').get('oauth-signing-key')?.v).toMatch(
      /^enc:v1:/,
    )
    await db.close()
    vi.stubEnv('DB_ENCRYPTION_KEY', 'cd'.repeat(32))
    db = new Store(file)
    await expect(oauthClient(db, origin, scope)).rejects.toThrow()
    await db.close()
    vi.stubEnv('DB_ENCRYPTION_KEY', 'ab'.repeat(32))
    db = new Store(file)
    expect((await oauthClient(db, origin, scope)).jwks).toEqual(keys)
    await db.set('account', true)
    await db.del('oauth-signing-key')
    await expect(oauthClient(db, origin, scope)).rejects.toThrow(/missing its OAuth/)
  } finally {
    await db.close()
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true })
  }
})
