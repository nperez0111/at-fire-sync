import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { test, expect } from 'vitest'
import { testApp } from './app.ts'
import { oauthClient } from '../src/oauth/client.ts'
import { scope } from '../src/storage/spaces.ts'
import { Store } from '../src/core/store.ts'
import type { Service } from '../src/http/service.ts'

test('OAuth redirects bind the callback to its browser and preserve the settings destination', async () => {
  const db = new Store(':memory:')
  const origin = 'https://sync.example.org'
  try {
    const oauth = {
      authorize(_handle: string, { state }: { state: string }) {
        db.set('state:fixture', { appState: state })
        return new URL('https://provider.example.org/authorize')
      },
      callback() {
        return { session: { did: 'did:plc:abcdefghijklmnopqrstuvwx' } }
      },
    } as unknown as Service['oauth']
    const app = testApp(db, origin, { oauth })
    const login = await app.request('/login', {
      method: 'POST',
      headers: { origin },
      body: 'handle=user.example.org&return=/settings/clients',
    })
    expect(login.status).toBe(303)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    expect(cookie).toMatch(/^__Host-flow=/)
    const path = '/callback?state=fixture'
    expect((await app.request(path)).status).toBe(403)
    const callback = await app.request(path, { headers: { cookie } })
    expect(callback.status).toBe(303)
    expect(callback.headers.get('location')).toBe('/settings/clients')
    expect(callback.headers.get('set-cookie')).toMatch(/^__Host-session=/)
  } finally {
    db.db.close()
  }
})

test('confidential AT client exposes only its public signing key and keeps Firefox discovery separate', async () => {
  const dir = mkdtempSync(tmpdir() + '/at-fire-')
  const db = new Store(':memory:')
  const origin = 'https://sync.example.org'
  try {
    const keyFile = dir + '/oauth.jwk'
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const key = { ...privateKey.export({ format: 'jwk' }), kid: 'test', use: 'sig', alg: 'ES256' }
    writeFileSync(keyFile, JSON.stringify(key))
    const oauth = await oauthClient(db, origin, scope, keyFile)
    const app = testApp(db, origin, { oauth })
    const json = async (path: string) => (await app.request(path)).json()
    expect(await json('/client-metadata.json')).toMatchObject({
      scope,
      token_endpoint_auth_method: 'private_key_jwt',
      jwks_uri: origin + '/jwks.json',
    })
    const keys = await json('/jwks.json')
    expect(keys).toMatchObject({ keys: [{ kid: 'test', x: key.x, y: key.y }] })
    expect(keys.keys[0]).not.toHaveProperty('d')
    expect(await json('/v1/jwks')).toEqual({ keys: [] })
    const signin = await app.request('/signin')
    expect(signin.headers.get('content-security-policy')).toContain('typeahead.waow.tech')
    expect((await app.request('/login', { method: 'POST', body: 'handle=a.example' })).status).toBe(
      403,
    )
    expect((await app.request('/1.5/1/storage/x', { method: 'POST', body: '[]' })).status).toBe(401)
  } finally {
    db.db.close()
    rmSync(dir, { recursive: true })
  }
})
