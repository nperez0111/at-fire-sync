import { test } from 'vitest'
import assert from 'node:assert/strict'
import { browserCookie, result, testApp } from './app.ts'
import { createLink } from '../src/firefox/link.ts'
import { nativeCode } from '../src/firefox/codes.ts'
import { androidClient, iosClient, profile } from '../src/firefox/identity.ts'
import { keys } from '../src/core/keys.ts'
import { credential } from '../src/firefox/tokens.ts'
import { hash, random, sessionKeys } from '../src/core/crypto.ts'
import { now } from '../src/core/time.ts'
import { Store } from '../src/core/store.ts'
import { type Context } from '../src/http/context.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://sync.example.org'
const sync = 'https://identity.mozilla.com/apps/oldsync'
const scope = `profile ${sync} https://identity.mozilla.com/tokens/session`

function fixture(client_id = iosClient) {
  const db = new Store(':memory:')
  const relink = () => createLink(db, did, origin, kid, hash('proof'))
  relink()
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
  function authorize() {
    const code_verifier = random()
    const { code } = nativeCode(db, {
      did,
      clientId: client_id,
      binding: hash(db.get(keys.link(did)).secret),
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
  return { call, authorize, refresh, status, db, headers, relink }
}

test('only a successful refresh extends a live grant and the linked session', async () => {
  const { db, authorize, refresh } = fixture()
  const login = await authorize()()
  const key = keys.mobileRefresh(hash(login.refresh_token))
  const session = keys.mobileSession(hash(sessionKeys(login.session_token).id))
  db.set(key, db.get(key), 120)
  db.set(session, db.get(session), 120)
  const expires = (k: string) =>
    Number(db.db.prepare('select expires from kv where k=?').get(k)?.expires)
  await assert.rejects(refresh(login.refresh_token, 'invalid'), { status: 403 })
  assert.ok(expires(key) <= now() + 120)
  await refresh(login.refresh_token, 'profile')
  for (const k of [key, session]) assert.ok(expires(k) > now() + 179 * 86400)
  db.set(key, db.get(key), -1)
  await assert.rejects(refresh(login.refresh_token, 'profile'), { status: 401 })
  db.db.close()
})

test('mobile exchanges a single-use PKCE code, discards broad access and refreshes by scope', async () => {
  const { call, authorize, refresh, status, headers, db } = fixture()
  const exchange = authorize()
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
  assert.equal(verify().key, result.key)
  await call('POST /v1/destroy', { refresh_token: token })
  assert.throws(verify, { status: 401 })
  assert.deepEqual(await status(token), { active: false })
  await assert.rejects(call(endpoint, undefined, s.access_token, kid), { status: 401 })
  await assert.rejects(refresh(token, sync), { status: 401 })
})

for (const clientId of [iosClient, androidClient])
  test(`${clientId} preserves its session after dropping the first access token and revokes both ways`, async () => {
    const { call, authorize, status, refresh } = fixture(clientId)
    const login = await authorize()()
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
    const next = await authorize()()
    await call('POST /v1/session/destroy', {}, 'fxs_' + sessionKeys(next.session_token).id)
    assert.deepEqual(await status(next.refresh_token), { active: false })
  })

test('settings isolates accounts, escapes names and disconnects only the selected grant', async () => {
  const { db, authorize, call, status } = fixture()
  const a = await authorize()(),
    b = await authorize()()
  const phone = await call('POST /v1/account/device', { name: 'My phone' }, a.refresh_token)
  const endpoint = 'GET /1.0/sync/1.5'
  const first = await call(endpoint, undefined, a.access_token, kid)
  const second = await call(endpoint, undefined, b.access_token, kid)
  const verify = (token: typeof first) => credential(db, origin, String(token.uid), token.id)
  assert.equal(verify(first).key, first.key)
  let html = ''
  const app = testApp(db, origin)
  const request = async (route: string, user = did, source = origin) => {
    const [method, path] = route.split(' ')
    html = await result(
      await app.request(path, {
        method,
        body:
          method === 'POST'
            ? new URLSearchParams({ id: phone.id, name: '<img src=x>' })
            : undefined,
        headers: { origin: source, cookie: browserCookie(db, user) },
      }),
    )
  }
  await assert.rejects(request('POST /settings/rename', 'did:plc:other'), { status: 404 })
  await assert.rejects(request('POST /settings/disconnect', did, 'https://evil.example'), {
    status: 403,
  })
  await request('POST /settings/rename')
  await request('GET /settings/clients')
  assert.match(html, /&lt;img src=x&gt;/)
  assert.ok(!html.includes('<img src=x>'))
  await request('POST /settings/disconnect')
  assert.throws(() => verify(first), { status: 401 })
  assert.equal(verify(second).key, second.key)
  await assert.rejects(call(endpoint, undefined, a.access_token, kid), { status: 401 })
  assert.deepEqual(await status(a.refresh_token), { active: false })
  assert.deepEqual(await status(b.refresh_token), { active: true })
  db.db.close()
})

test('device registration and sign-out are isolated to the current mobile refresh token', async () => {
  const { call, authorize, status } = fixture()
  const a = await authorize()()
  const b = await authorize()()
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
  const { call, authorize, status, refresh, relink, db } = fixture()
  const pending = authorize()
  const { access_token, refresh_token } = await authorize()()
  const token = await call('GET /1.0/sync/1.5', undefined, access_token, kid)
  relink()
  assert.throws(() => credential(db, origin, String(token.uid), token.id), { status: 401 })
  await assert.rejects(pending(), { status: 401 })
  assert.deepEqual(await status(refresh_token), { active: false })
  await assert.rejects(refresh(refresh_token, sync), { status: 401 })
  await assert.rejects(call('GET /v1/account/devices', undefined, refresh_token), { status: 401 })
  await assert.rejects(call('GET /v1/profile', undefined, access_token), { status: 401 })
})
