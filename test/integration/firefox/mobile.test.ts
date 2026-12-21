import { test } from 'vitest'
import assert from 'node:assert/strict'
import { browserCookie, result, testApp } from '../../support/app.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { nativeCode } from '../../../src/firefox/codes.ts'
import { androidClient, iosClient, profile } from '../../../src/firefox/identity.ts'
import { keys } from '../../../src/core/keys.ts'
import { credential } from '../../../src/firefox/tokens.ts'
import { hash, random, sessionKeys } from '../../../src/core/crypto.ts'
import { now } from '../../../src/core/time.ts'
import { Store } from '../../../src/core/store.ts'
import { type Context } from '../../../src/http/context.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://sync.example.org'
const sync = 'https://identity.mozilla.com/apps/oldsync'
const scope = `profile ${sync} https://identity.mozilla.com/tokens/session`

async function fixture(client_id = iosClient) {
  const db = new Store(':memory:')
  const relink = () => createLink(db, did, origin, kid, hash('proof'))
  await relink()
  const headers: Record<string, string> = {}
  const app = testApp(db, origin, {
    oauth: {
      identityResolver: { resolve: async () => ({ did, handle: 'alice.example.org' }) },
    } as unknown as Context['oauth'],
  })
  async function call(route: string, data?: object, token?: string, key?: string): Promise<any> {
    const [method, path] = route.split(' ')
    const response = await app.request(path, {
      method,
      body: data ? JSON.stringify(data) : undefined,
      headers: {
        ...(token && { authorization: 'Bearer ' + token }),
        ...(key && { 'x-keyid': key }),
      },
    })
    Object.assign(headers, Object.fromEntries(response.headers))
    return result(response)
  }
  async function authorize() {
    const code_verifier = random()
    const { code } = await nativeCode(db, {
      did,
      clientId: client_id,
      binding: hash((await db.get(keys.link(did))).secret),
      scope,
      challenge: hash(code_verifier),
      jwe: 'encrypted',
    })
    return (extra = {}) =>
      call('POST /v1/oauth/token', {
        grant_type: 'authorization_code',
        client_id,
        code,
        code_verifier,
        ...extra,
      })
  }
  const refresh = (refresh_token: string, scope: string, extra = {}) =>
    call('POST /v1/oauth/token', {
      grant_type: 'refresh_token',
      client_id,
      refresh_token,
      scope,
      ...extra,
    })
  const status = (token: string) =>
    call('POST /v1/introspect', { token, token_type_hint: 'refresh_token' })
  async function signIn() {
    const exchange = await authorize()
    return exchange()
  }
  return { call, authorize, signIn, refresh, status, db, headers, relink }
}

test('account status checks the UID and validates mobile credentials before responding', async () => {
  const { db, signIn, call, relink } = await fixture()
  const { refresh_token, session_token } = await signIn()
  const session = 'fxs_' + sessionKeys(session_token).id
  const route = `GET /v1/account/status?uid=${profile(did).uid}`
  assert.deepEqual(await call('GET /v1/account/status?uid=unknown'), { exists: false })
  assert.deepEqual(await call(route), { exists: true })
  assert.deepEqual(await call(route, undefined, refresh_token), { exists: true })
  await assert.rejects(call(route, undefined, session), { status: 403 })
  await relink()
  await assert.rejects(call(route, undefined, refresh_token), { status: 401 })
  await assert.rejects(call(route, undefined, session), { status: 401 })
  await db.close()
})

test('only a successful refresh extends a live grant and the linked session', async () => {
  const { db, signIn, refresh } = await fixture()
  const login = await signIn()
  const key = keys.mobileRefresh(hash(login.refresh_token))
  const session = keys.mobileSession(hash(sessionKeys(login.session_token).id))
  await db.set(key, await db.get(key), 120)
  await db.set(session, await db.get(session), 120)
  await assert.rejects(refresh(login.refresh_token, 'invalid'), { status: 403 })
  for (const k of [key, session]) assert.ok((await db.earliestExpiry(k, k)) <= now() + 120)
  await refresh(login.refresh_token, 'profile')
  assert.ok((await db.earliestExpiry(key, session)) > now() + 179 * 86400)
  await db.set(key, await db.get(key), -1)
  await assert.rejects(refresh(login.refresh_token, 'profile'), { status: 401 })
  await db.close()
})

test('mobile exchanges a single-use PKCE code, discards broad access and refreshes by scope', async () => {
  const { call, authorize, refresh, status, headers, db } = await fixture()
  const exchange = await authorize()
  await assert.rejects(exchange({ client_id: '5882386c6d801776' }), { status: 401 })
  await assert.rejects(exchange({ code_verifier: random() }), { status: 401 })
  const login = await exchange()
  await assert.rejects(exchange(), { status: 401 })
  assert.equal(login.keys_jwe, 'encrypted')
  assert.equal(login.scope, scope)
  await call('POST /v1/destroy', { token: login.access_token })
  await assert.rejects(call('GET /v1/profile', undefined, login.access_token), { status: 401 })
  const token = login.refresh_token
  assert.deepEqual(await status(token), { active: true })
  await assert.rejects(refresh(token, 'profile', { client_id: androidClient }), { status: 401 })
  await assert.rejects(refresh(token, 'profile bogus'), { status: 403 })
  const p = await refresh(token, 'profile', { ttl: 300 })
  assert.equal(p.expires_in, 300)
  assert.equal(p.refresh_token, undefined)
  assert.equal(p.keys_jwe, undefined)
  const user = await call('GET /v1/profile', undefined, p.access_token)
  assert.equal(user.uid, profile(did).uid)
  assert.equal(user.displayName, '@alice.example.org')
  assert.equal(typeof user.avatar, 'string')
  assert.equal(user.avatarDefault, true)
  const endpoint = 'GET /1.0/sync/1.5'
  await assert.rejects(call(endpoint, undefined, p.access_token, kid), { status: 401 })
  const s = await refresh(token, sync)
  await assert.rejects(call('GET /v1/profile', undefined, s.access_token), { status: 403 })
  await assert.rejects(call(endpoint, undefined, s.access_token, 'wrong'), { status: 401 })
  const result = await call(endpoint, undefined, s.access_token, kid)
  assert.ok(Math.abs(+headers['x-timestamp'] - now()) < 5)
  const verify = () => credential(db, origin, String(result.uid), result.id)
  assert.equal((await verify()).key, result.key)
  await call('POST /v1/destroy', { refresh_token: token })
  await assert.rejects(verify(), { status: 401 })
  assert.deepEqual(await status(token), { active: false })
  await assert.rejects(call(endpoint, undefined, s.access_token, kid), { status: 401 })
  await assert.rejects(refresh(token, sync), { status: 401 })
})

for (const clientId of [iosClient, androidClient])
  test(`${clientId} preserves its session after dropping the first access token and revokes both ways`, async () => {
    const { call, signIn, status, refresh } = await fixture(clientId)
    const login = await signIn()
    assert.match(login.session_token, /^[a-f0-9]{64}$/)
    const bearer = 'fxs_' + sessionKeys(login.session_token).id
    await call('POST /v1/destroy', { token: login.access_token })
    const phone = await call('POST /v1/account/device', { type: 'mobile' }, login.refresh_token)
    const attached = 'GET /v1/account/attached_clients'
    const [device] = await call(attached, undefined, bearer)
    assert.equal(device.deviceId, phone.id)
    assert.equal(device.deviceType, 'mobile')
    assert.equal(device.isCurrentSession, true)
    assert.equal(device.clientId, clientId)
    assert.equal(device.userAgent, clientId === iosClient ? 'Firefox iOS' : 'Firefox Android')
    assert.equal((await refresh(login.refresh_token, 'profile')).session_token, undefined)
    await call('POST /v1/destroy', { refresh_token: login.refresh_token })
    await assert.rejects(call(attached, undefined, bearer), { status: 401 })
    const next = await signIn()
    await call('POST /v1/session/destroy', {}, 'fxs_' + sessionKeys(next.session_token).id)
    assert.deepEqual(await status(next.refresh_token), { active: false })
  })

test('settings isolates accounts, returns device names as JSON and disconnects only the selected grant', async () => {
  const { db, signIn, call, status } = await fixture()
  const a = await signIn(),
    b = await signIn()
  const phone = await call('POST /v1/account/device', { name: 'My phone' }, a.refresh_token)
  const endpoint = 'GET /1.0/sync/1.5'
  const first = await call(endpoint, undefined, a.access_token, kid)
  const second = await call(endpoint, undefined, b.access_token, kid)
  const verify = (token: typeof first) => credential(db, origin, String(token.uid), token.id)
  assert.equal((await verify(first)).key, first.key)
  const app = testApp(db, origin)
  const request = async (route: string, user = did, source = origin) => {
    const [method, path] = route.split(' ')
    return result(
      await app.request(path, {
        method,
        body:
          method === 'POST'
            ? new URLSearchParams({ id: phone.id, name: '<img src=x>' })
            : undefined,
        headers: { origin: source, cookie: await browserCookie(db, user) },
      }),
    )
  }
  await assert.rejects(request('POST /settings/rename', 'did:plc:other'), { status: 404 })
  await assert.rejects(request('POST /settings/disconnect', did, 'https://evil.example'), {
    status: 403,
  })
  await request('POST /settings/rename')
  const clients = await request('GET /api/settings/clients')
  assert.ok(
    clients.devices.some(
      (device: { id: string; name: string }) =>
        device.id === phone.id && device.name === '<img src=x>',
    ),
  )
  await request('POST /settings/disconnect')
  await assert.rejects(verify(first), { status: 401 })
  assert.equal((await verify(second)).key, second.key)
  await assert.rejects(call(endpoint, undefined, a.access_token, kid), { status: 401 })
  assert.deepEqual(await status(a.refresh_token), { active: false })
  assert.deepEqual(await status(b.refresh_token), { active: true })
  await db.close()
})

test('device registration and sign-out are isolated to the current mobile refresh token', async () => {
  const { call, signIn, status } = await fixture()
  const a = await signIn()
  const b = await signIn()
  const update = 'POST /v1/account/device'
  const list = 'GET /v1/account/devices'
  await assert.rejects(call(list, undefined, a.access_token), { status: 401 })
  const phone = await call(
    update,
    { name: 'Phone', type: 'mobile', availableCommands: { send: 'key' } },
    a.refresh_token,
  )
  const tablet = await call(update, { name: 'Tablet', type: 'tablet' }, b.refresh_token)
  const renamed = await call(update, { name: 'New name' }, a.refresh_token)
  assert.equal(renamed.id, phone.id)
  assert.deepEqual(renamed.availableCommands, { send: 'key' })
  assert.equal(renamed.pushEndpointExpired, false)
  const devices = await call(list, undefined, a.refresh_token)
  assert.deepEqual(
    devices.map((d: { isCurrentDevice: boolean }) => d.isCurrentDevice),
    [true, false],
  )
  assert.deepEqual(devices[0].location, {})
  const destroy = 'POST /v1/account/device/destroy'
  await assert.rejects(call(destroy, { id: tablet.id }, a.refresh_token), { status: 403 })
  await call(destroy, { id: phone.id }, a.refresh_token)
  assert.deepEqual(await status(a.refresh_token), { active: false })
  await assert.rejects(call('GET /v1/profile', undefined, a.access_token), { status: 401 })
  assert.equal((await call(list, undefined, b.refresh_token)).length, 1)
})

test('replacing a link invalidates pending mobile codes, refresh, device and access credentials', async () => {
  const { call, authorize, signIn, status, refresh, relink, db } = await fixture()
  const pending = await authorize()
  const { access_token, refresh_token } = await signIn()
  const token = await call('GET /1.0/sync/1.5', undefined, access_token, kid)
  await relink()
  await assert.rejects(credential(db, origin, String(token.uid), token.id), { status: 401 })
  await assert.rejects(pending(), { status: 401 })
  assert.deepEqual(await status(refresh_token), { active: false })
  await assert.rejects(refresh(refresh_token, sync), { status: 401 })
  await assert.rejects(call('GET /v1/account/devices', undefined, refresh_token), { status: 401 })
  await assert.rejects(call('GET /v1/profile', undefined, access_token), { status: 401 })
})
