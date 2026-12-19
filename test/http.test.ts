import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  AtprotoHandleResolverNode,
  OAuthCallbackError,
  OAuthResponseError,
} from '@atproto/oauth-client-node'
import { test, expect, vi } from 'vitest'
import { testApp } from './app.ts'
import { oauthClient } from '../src/oauth/client.ts'
import { scope } from '../src/space/personal.ts'
import { Store } from '../src/core/store.ts'
import type { Service } from '../src/app/service.ts'

test('login distinguishes an unresolved handle from a temporary lookup failure in one SDK pass', async () => {
  const db = new Store(':memory:')
  const origin = 'https://sync.example.org'
  const resolve = vi.spyOn(AtprotoHandleResolverNode.prototype, 'resolve').mockResolvedValue(null)
  try {
    const oauth = await oauthClient(db, origin, scope)
    const app = testApp(db, origin, { oauth })
    const submit = (handle: string, target: string, accept = 'text/html') =>
      app.request('/login', {
        method: 'POST',
        headers: { origin, accept },
        body: `handle=${handle}&return=${target}`,
      })
    const missing = await submit('@Firefox.bookhive.social', '/pair')
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(missing.status).toBe(400)
    expect(missing.headers.has('retry-after')).toBe(false)
    expect(missing.headers.has('set-cookie')).toBe(false)
    expect(missing.headers.get('cache-control')).toBe('no-store')
    const html = await missing.text()
    expect(html).toContain('Check the spelling')
    expect(html).toContain('value="firefox.bookhive.social"')
    expect(html).toContain('name="return" value="/pair"')

    resolve.mockRejectedValueOnce(new Error('private upstream details'))
    const failed = await submit('offline.example.org', 'https://evil.example')
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(failed.status).toBe(503)
    expect(failed.headers.get('retry-after')).toBe('10')
    const retry = await failed.text()
    expect(retry).toContain('Try again shortly')
    expect(retry).not.toMatch(/Check the spelling|private upstream details|evil\.example/)

    const json = await submit('missing.example.org', '/settings', 'application/json')
    expect(json.status).toBe(400)
    expect(await json.json()).toBe(0)
  } finally {
    resolve.mockRestore()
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
      expect(html).toMatch(
        /<details class="error-details"><summary>Error details<\/summary>.*HTTP 503.*HTTP 401.*invalid_client.*<\/details>/s,
      )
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

test.each(['/settings/clients', '/bookmarks'])(
  'OAuth redirects bind the callback to its browser and preserve %s',
  async (target) => {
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
  },
)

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
    const signin = await app.request('/signin')
    expect(signin.headers.get('content-security-policy')).toContain('public.api.bsky.app')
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
