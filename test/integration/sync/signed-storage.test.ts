import { keys } from '../../../src/core/keys.ts'
import { initialized, marker } from '../../support/generation.ts'
import { test } from 'vitest'
import { recentlyChecked } from '../../../src/oauth/checks.ts'
import assert from 'node:assert/strict'
import {
  browserCookie,
  pageHeaders,
  result as responseBody,
  testApp,
  testDevice,
} from '../../support/app.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { credential, issueForDevice } from '../../../src/firefox/tokens.ts'
import { Failure } from '../../../src/core/validation.ts'
import { hash, random, sessionKeys } from '../../../src/core/crypto.ts'
import { now } from '../../../src/core/time.ts'
import { Store } from '../../../src/core/store.ts'
import { hawkAuthorization } from '../../support/hawk.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://storage.example.org'
function fixture() {
  const db = new Store(':memory:')
  const records = initialized(did, kid)
  let outage = false
  const call = async (op: string, args: any) => {
    if (op === 'getSpace')
      return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
    if (op === 'getRecord') return records.get(args.rkey) ?? null
    if (op === 'listRecords') return { records: [...records.values()] }
    assert.equal(op, 'applyWrites')
    assert.ok(JSON.stringify(args).length < 1000000)
    if (outage) throw new Failure(503)
    for (const w of args.writes)
      if (w.$type.endsWith('#create') === records.has(w.rkey)) throw new Failure(503)
    for (const w of args.writes)
      if (w.value) records.set(w.rkey, { value: w.value })
      else records.delete(w.rkey)
  }
  const app = testApp(db, origin, { getRemote: async () => call })
  const signed = (auth: Awaited<ReturnType<typeof issueForDevice>>) =>
    function request(path: string, method = 'GET', body = '') {
      const full = '/1.5/' + auth.uid + path
      const headers = new Headers({
        authorization: hawkAuthorization(auth, method, full),
      })
      return {
        headers,
        response: undefined as Response | undefined,
        async run() {
          this.response = await app.request(full, { method, body: body || undefined, headers })
          return responseBody(this.response)
        },
      }
    }
  return { db, call, app, signed, records, fail: () => (outage = true) }
}

test('signed conditional and newline responses preserve wire metadata and bodies', async () => {
  const { signed, db } = fixture()
  const issue = await testDevice(db, origin, did, kid)
  const request = signed(await issue())
  const path = '/storage/tabs'
  const modified = await request(path + '/one', 'PUT', '{"payload":"ok"}').run()
  const list = request(path)
  list.headers.set('accept', 'application/newlines')
  assert.equal(await list.run(), '"one"\n')
  assert.equal(list.response!.headers.get('x-weave-records'), '1')
  const stale = request(path, 'DELETE')
  stale.headers.set('x-if-unmodified-since', '0')
  await assert.rejects(stale.run(), { status: 412 })
  assert.equal(stale.response!.headers.get('x-last-modified'), modified.toFixed(2))
  assert.equal(await stale.response!.text(), '0')
  const unchanged = request(path)
  unchanged.headers.set('x-if-modified-since', modified.toFixed(2))
  await unchanged.run()
  assert.equal(unchanged.response!.status, 304)
  assert.equal(unchanged.response!.body, null)
})

test('desktop sign-out invalidates Hawk credentials even without the device index', async () => {
  const { db, app, signed } = fixture()
  const id = random()
  const grant = keys.session(hash(id))
  const link = await createLink(db, did, origin, kid, hash('proof'))
  await db.set(grant, { did, binding: hash(link.secret) })
  const request = signed(await issueForDevice({ db, origin }, link, grant))
  await request('/info/collections').run()
  const response = await app.request('/v1/session/destroy', {
    method: 'POST',
    headers: { authorization: 'Bearer fxs_' + id },
    body: '{}',
  })
  assert.equal(response.status, 200)
  await assert.rejects(request('/info/collections').run(), { status: 401 })
})

test('desktop PKCE, token exchange and session-bound storage credential revocation', async () => {
  const { signed, app, db, records } = fixture()
  records.clear()
  const cookie = await browserCookie(db, did)
  const post = async (path: string, data: object, authorization = '') =>
    responseBody(
      await app.request(path, {
        method: 'POST',
        body: JSON.stringify(data),
        headers: { ...pageHeaders(origin, did, cookie), authorization },
      }),
    )
  const get = async (path: string, authorization: string, kid?: string) =>
    responseBody(
      await app.request(path, { headers: { authorization, ...(kid && { 'x-keyid': kid }) } }),
    )
  const verifier = random()
  const { transaction } = await post('/begin', {})
  const finish = () =>
    post('/finish', {
      transaction,
      proof: hash('proof'),
      kid,
      challenge: hash(verifier),
      jwe: 'encrypted',
    })
  const login = await finish()
  assert.equal((await post('/session-key', {})).wrappingKey, login.wrappingKey)
  assert.match(login.wrappingKey, /^[\w-]{43}$/)
  const other = await browserCookie(db, did, random())
  const sessionKey = (cookie: string, from = origin) =>
    app.request('/session-key', {
      method: 'POST',
      headers: { ...pageHeaders(origin, did, cookie), origin: from },
      body: '{}',
    })
  assert.equal((await sessionKey(other)).status, 403)
  const unlock = keys.unlock(hash('fixture'))
  const expires = await db.earliestExpiry(keys.browser(hash('fixture')), unlock)
  assert.ok(expires > now() + 890 && expires <= now() + 900)
  await db.set(unlock, await db.get(unlock), 60)
  const cached = await post('/pair/start', { kid, proof: hash('proof'), cached: true })
  assert.equal(cached.wrappingKey, login.wrappingKey)
  assert.ok(cached.remaining > 0 && cached.remaining <= 60)
  assert.ok((await db.earliestExpiry(keys.browser(hash('fixture')), unlock)) <= now() + 60)
  await db.set(unlock, await db.get(unlock), 0)
  assert.equal((await sessionKey(cookie)).status, 403)
  const dashboard = async () => (await app.request('/api/settings', { headers: { cookie } })).json()
  assert.equal((await dashboard()).linked, true)
  assert.equal((await sessionKey(cookie, 'https://other.example')).status, 403)
  await app.request('/settings/logout', { method: 'POST', headers: { cookie: other, origin } })
  assert.equal((await sessionKey(other)).status, 403)
  const activity = async (session = cookie) =>
    responseBody(await app.request('/sync-status', { headers: { cookie: session } }))
  assert.deepEqual(await activity(), { lastSuccess: null })
  await assert.rejects(finish(), { status: 403 })
  const exchange = (code_verifier: string) => {
    return post(
      '/v1/oauth/token',
      {
        grant_type: 'authorization_code',
        code: login.code,
        code_verifier,
        client_id: '5882386c6d801776',
      },
      'Bearer fxs_' + sessionKeys(login.sessionToken).id,
    )
  }
  await assert.rejects(exchange('wrong'), { status: 401 })
  const access = (await exchange(verifier)) as any
  assert.equal(access.keys_jwe, 'encrypted')
  const credentials = sessionKeys(login.sessionToken)
  const ts = now()
  const hawk = hawkAuthorization(credentials, 'GET', '/v1/session/status', { ts })
  await assert.rejects(get('/v1/session/status', hawk), { status: 401 })
  await assert.rejects(exchange(verifier), { status: 401 })
  const bearer = 'Bearer ' + access.access_token
  await assert.rejects(get('/1.0/sync/1.5', bearer), { status: 401 })
  const token = await get('/1.0/sync/1.5', bearer, kid)
  assert.equal(token.api_endpoint, origin + '/1.5/' + token.uid)
  const request = signed(token)
  const read = request('/info/collections')
  assert.deepEqual(await read.run(), {})
  assert.deepEqual(await activity(), { lastSuccess: null })
  await request('/storage/tabs/a', 'PUT', '{"payload":"example"}').run()
  assert.ok((await activity()).lastSuccess >= ts)
  assert.equal((await dashboard()).welcome, true)
  assert.equal((await dashboard()).welcome, false)
  await assert.rejects(activity(await browserCookie(db, did, random())), { status: 403 })
  await assert.rejects(read.run(), { status: 401 })
  await assert.rejects(credential(db, 'https://other.example.org', String(token.uid), token.id), {
    status: 401,
  })
  await post('/v1/session/destroy', {}, 'Bearer fxs_' + credentials.id)
  await assert.rejects(get('/1.0/sync/1.5', bearer, kid), { status: 401 })
  await assert.rejects(request('/info/collections').run(), { status: 401 })
})

test('batch stays invisible until commit; failed writes never replace a snapshot', async () => {
  const { signed, db, fail } = fixture()
  const issue = await testDevice(db, origin, did, kid)
  const request = signed(await issue())
  const path = '/storage/tabs'
  const pending = request(path + '?batch=true', 'POST', '[{"id":"a","payload":"opaque"}]')
  const { batch } = (await pending.run()) as any
  assert.equal(pending.response?.status, 202)
  assert.equal(recentlyChecked(db, did), false)
  assert.deepEqual(await request(path).run(), [])
  assert.equal(recentlyChecked(db, did), true)
  const result = (await request(
    path + '?batch=' + batch + '&commit=true',
    'POST',
    '[{"id":"b","payload":"x","ttl":0}]',
  ).run()) as any
  assert.deepEqual(await request(path).run(), ['a'])
  const read = request(path + '/a')
  assert.equal(((await read.run()) as any).payload, 'opaque')
  assert.equal(Number(read.response?.headers.get('x-last-modified')), result.modified)
  const stale = request(path + '/a', 'PUT', '{"payload":"new"}')
  stale.headers.set('x-if-unmodified-since', '0')
  await assert.rejects(stale.run(), { status: 412 })
  fail()
  await assert.rejects(request(path + '/a', 'DELETE').run(), { status: 503 })
  const status = await db.get(keys.syncStatus(did))
  assert.equal(status.error, 'unavailable')
  assert.equal(status.collections.tabs.bytes, 6)
  assert.equal(status.collections.tabs.count, 1)
  assert.ok(!JSON.stringify(status).includes('opaque'))
  assert.deepEqual(await request(path).run(), ['a'])
})

test('Sync rejects unverified links and missing or changed markers before writing', async () => {
  const { signed, db, records } = fixture()
  const issue = await testDevice(db, origin, did, kid)
  const request = signed(await issue())
  const write = () => request('/storage/tabs/a', 'PUT', '{"payload":"x"}').run()
  const link = await db.get(keys.link(did))
  await db.set(keys.link(did), { ...link, generation: undefined })
  await assert.rejects(write(), { status: 401 })
  await db.set(keys.link(did), link)
  const before = [...records.keys()].filter((k) => k !== 'generation')
  records.delete('generation')
  await assert.rejects(write(), { status: 409 })
  records.set('generation', marker(did, kid, hash('other')))
  await assert.rejects(write(), { status: 409 })
  assert.deepEqual([...records.keys()], [...before, 'generation'])
})
