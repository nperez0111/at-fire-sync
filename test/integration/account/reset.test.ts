import { keys } from '../../../src/core/keys.ts'
import { expect, test } from 'vitest'
import { hash, sessionKeys } from '../../../src/core/crypto.ts'
import { androidClient } from '../../../src/firefox/identity.ts'
import { Store } from '../../../src/core/store.ts'
import { grantStore } from '../../../src/oauth/client.ts'
import { recentlyChecked } from '../../../src/oauth/checks.ts'
import { createLink } from '../../../src/firefox/link.ts'
import type { Service } from '../../../src/app/service.ts'
import { collection, ref, scope } from '../../../src/space/personal.ts'
import { generationDigest, verifyGeneration } from '../../../src/space/generation.ts'
import { initialWrites } from '../../../src/space/publication.ts'
import { planReset } from '../../../src/space/reset.ts'
import { openPasskeys } from '../../../src/space/passkeys.ts'
import type { Call } from '../../../src/space/remote.ts'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://sync.example.org'
const other = 'did:plc:other'
const mobile = { platform: 'android', code_challenge: hash('pkce'), clientId: androidClient }

const deletion = '/settings/delete'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const proof = hash('proof')
const owner = hash(kid)
const head = `head-${owner}`

async function fixture(path = '/reset') {
  const db = new Store(':memory:')
  const grants = grantStore(db)
  await db.set(keys.at(did), { token: 'original' })
  const records = new Map<string, any>([
    ['generation', { $type: collection, version: 1, digest: generationDigest(did, kid, proof) }],
  ])
  for (const w of initialWrites(kid)) records.set(w.rkey, w.value)
  const cid = (value: unknown) => hash(JSON.stringify(value))
  const provider = {
    did,
    scope,
    policy: 'com.atproto.personalspace.policy',
    collection,
    fail: 0,
    ignore: false,
    writes: 0,
    reads: 0,
  }
  const call: Call = async (op, args: any) => {
    provider.reads++
    expect(args.space).toBe(ref(did))
    if (op === 'getSpace') return { space: args.space, policy: { $type: provider.policy } }
    expect(args.repo).toBe(did)
    if (op === 'getRecord') {
      const value = records.get(args.rkey)
      return value ? { value, cid: cid(value) } : null
    }
    if (op === 'listRecords') {
      expect(args.collection).toBe(collection)
      expect(args.excludeValues).toBe(true)
      const start = Number(args.cursor || 0)
      const end = start + Math.min(args.limit, 80)
      return {
        records: [...records]
          .slice(start, end)
          .map(([rkey, value]) => ({ rkey, cid: cid(value), collection: provider.collection })),
        cursor: records.size > end ? String(end) : undefined,
      }
    }
    expect(op).toBe('applyWrites')
    if (args.writes[0].$type === 'com.atproto.space.applyWrites#create') {
      expect(records.size).toBe(0)
      expect(args.writes[0].rkey).toBe('generation')
      expect(args.writes).toHaveLength(4)
    } else {
      provider.writes++
      if (provider.fail === provider.writes) throw Error('provider offline')
    }
    expect(args.writes.length).toBeLessThanOrEqual(200)
    for (const w of args.writes) {
      expect(w.collection).toBe(collection)
      if (records.has(w.rkey) === w.$type.endsWith('#create')) throw Error('conflict')
    }
    if (!provider.ignore)
      for (const w of args.writes) {
        if (w.value) records.set(w.rkey, w.value)
        else records.delete(w.rkey)
      }
    return {}
  }
  const oauth = {
    async authorize(account: string, options: { state: string; prompt: string; scope: string }) {
      expect(account).toBe(did)
      expect(options.prompt).toBe('login')
      expect(options.scope).toBe(scope)
      await db.set(keys.state('fixture'), { appState: options.state })
      return new URL('https://auth.example.org')
    },
    callback: async (params: URLSearchParams) => {
      await db.del(keys.state(params.get('state')!))
      if (params.has('error')) throw Error('private provider details')
      // The SDK attempts to revoke an existing grant before storing its replacement.
      try {
        if (await grants.get(provider.did)) await grants.del(provider.did)
      } catch {
        // A failed revoke does not prevent the SDK from attempting the set.
      }
      await grants.set(provider.did, { token: 'fresh' })
      return {
        session: { did: provider.did, getTokenInfo: async () => ({ scope: provider.scope }) },
      }
    },
    restore: async () => ({ did }),
  } as unknown as Service['oauth']
  const app = testApp(db, origin, { oauth, getRemote: async () => call })
  let cookie = await browserCookie(db, did)
  await db.set(keys.mobileBrowser(hash('fixture')), mobile)
  async function request(path: string, body?: string, session = cookie, source = origin) {
    return app.request(path, {
      headers:
        path === '/begin'
          ? pageHeaders(
              source,
              (await db.get(keys.browser(hash(session.split('=')[1])))) ?? did,
              session,
            )
          : { cookie: session, origin: source, accept: 'text/html' },
      method: body === undefined ? 'GET' : 'POST',
      body,
    })
  }
  function rotate(response: Response) {
    cookie = response.headers.get('set-cookie')!.split(';')[0]
  }
  async function page(session = cookie) {
    const response = await app.request('/api' + path, { headers: { cookie: session } })
    expect(response.headers.get('cache-control')).toBe('no-store')
    return response.json()
  }
  async function csrf() {
    const { csrf } = await page()
    expect(csrf).toMatch(/^\w+$/)
    return 'csrf=' + csrf
  }
  async function start(option = '') {
    const login = await request(path + '/login', (await csrf()) + option)
    expect(login.status).toBe(303)
    const flow = login.headers.get('set-cookie')!.split(';')[0]
    return cookie + '; ' + flow
  }
  async function reauth(option = '') {
    return request('/callback?state=fixture', undefined, await start(option))
  }
  async function confirmation(option = '') {
    const response = await reauth(option)
    expect(response.headers.get('location')).toBe(path)
    rotate(response)
    return (await csrf()) + '&confirm=DELETE'
  }
  return {
    app,
    db,
    records,
    provider,
    call,
    request,
    rotate,
    page,
    csrf,
    start,
    reauth,
    confirmation,
  }
}

test.each(['/reset', deletion])(
  '%s exposes the pre-login saved-key owner only during its confirmation',
  async (path) => {
    const f = await fixture(path)
    try {
      const workspace = async () => (await f.request('/api/settings')).json()
      const { binding } = await workspace()
      expect(binding).toBeTruthy()
      await f.db.set(keys.state('fixture'), { appState: 'login' })
      await f.db.set(keys.loginFlow(hash('login')), { started: Date.now(), target: '/settings' })
      const login = await f.request(
        '/callback?state=fixture',
        undefined,
        '__Host-session=fixture; __Host-flow=login',
      )
      expect(login.status).toBe(303)
      f.rotate(login)
      const rotated = await workspace()
      expect(rotated.binding).not.toBe(binding)
      expect(rotated.continuityBinding).toBe(binding)
      expect(await f.page()).not.toHaveProperty('originalBinding')
      const body = await f.confirmation()
      expect((await workspace()).binding).not.toBe(rotated.binding)
      expect((await workspace()).continuityBinding).not.toBe(binding)
      expect(await f.page()).toMatchObject({ confirming: true, originalBinding: binding })
      const otherAction = path === deletion ? '/reset' : deletion
      expect(await (await f.request('/api' + otherAction)).json()).not.toHaveProperty(
        'originalBinding',
      )
      expect(await f.page(await browserCookie(f.db, did, 'second'))).not.toHaveProperty(
        'originalBinding',
      )
      expect((await f.request(path, body.replace('confirm=DELETE', 'cancel=yes'))).status).toBe(303)
      expect(await f.page()).not.toHaveProperty('originalBinding')
    } finally {
      await f.db.close()
    }
  },
)

test.each(['/reset', deletion])('%s revokes trusted unlock in a second browser', async (path) => {
  const f = await fixture(path)
  try {
    await createLink(f.db, did, origin, kid, proof)
    const cookie = await browserCookie(f.db, did, 'second')
    const model = await (await f.app.request('/api/zen', { headers: { cookie } })).json()
    expect(model.trustBinding).toBeTruthy()
    const probe = () =>
      f.app.request('/api/bookmarks/session', {
        headers: {
          cookie,
          'x-account-binding': model.binding,
          'x-trust-binding': model.trustBinding,
        },
      })
    expect((await probe()).status).toBe(204)
    const body = await f.confirmation()
    expect((await probe()).status).toBe(204)
    expect((await f.request(path, body)).status).toBeLessThan(400)
    expect((await probe()).status).toBe(403)
  } finally {
    await f.db.close()
  }
})

test.each(['/reset', deletion])(
  '%s protects the other account during grant replacement',
  async (path) => {
    const f = await fixture(path)
    await browserCookie(f.db, other, 'neighbor')
    await f.db.set(keys.at(other), { token: 'keep' })
    f.provider.did = other
    const response = await f.reauth()
    expect(response.status).toBe(403)
    const html = await response.text()
    expect(html).toContain('same Atmosphere account')
    expect(html).toContain(`href="${path}"`)
    expect(await f.db.get(keys.at(other))).toEqual({ token: 'keep' })
    expect(await f.db.get(keys.browser(hash('neighbor')))).toBe(other)
    expect(await f.db.get(keys.at(did))).toEqual({ token: 'original' })
    expect(await f.db.liveKeys([keys.resetAuth.kind])).toEqual([])
    expect(f.provider.reads).toBe(0)
    f.provider.did = did
    await f.confirmation()
    expect(await f.db.get(keys.at(did))).toMatchObject({ token: 'fresh' })
    expect(await f.db.get(keys.browser(hash('fixture')))).toBeUndefined()
  },
)

test.each(['/reset', deletion])(
  '%s retries in place without exposing callback details',
  async (path) => {
    const f = await fixture(path)
    const cookies = await f.start()
    for (const [query, session] of [
      ['state=fixture', '__Host-session=fixture'],
      ['state=fixture&state=duplicate', cookies],
      ['state=expired', cookies],
      ['state=fixture', cookies.split('; ')[1]],
    ]) {
      const response = await f.request('/callback?' + query, undefined, session)
      expect(response.status).toBe(403)
      const html = await response.text()
      expect(html).toContain('same browser')
      expect(html).toContain(`href="${path}"`)
    }
    const denied = await f.request(
      '/callback?state=fixture&error=access_denied&error_description=private',
      undefined,
      cookies,
    )
    expect(denied.status).toBe(503)
    const html = await denied.text()
    expect(html).toContain('canceled or denied')
    expect(html).toContain(`href="${path}"`)
    expect(html).not.toMatch(/private|fixture|\/signin/)
    expect(await f.db.get(keys.at(did))).toEqual({ token: 'original' })
    expect(f.provider.reads).toBe(0)
    const body = await f.confirmation()
    const invalid = await f.request(path, body.replace('DELETE', 'delete'))
    expect(invalid.status).toBe(400)
    expect(await invalid.text()).toContain('Type DELETE')
    const expired = await f.request(path, 'csrf=invalid')
    expect(expired.status).toBe(403)
    expect(await expired.text()).toContain(`href="${path}"`)
  },
)

test('delete requires fresh same-account OAuth and a purpose-bound, single-use confirmation', async () => {
  const f = await fixture(deletion)
  expect(await f.page('')).toEqual({ redirect: '/signin?returnTo=/settings' })
  const initial = await f.page()
  expect(initial.confirming).toBe(false)
  expect(initial.erase).toBeUndefined()
  const start = await f.csrf()
  expect((await f.request(deletion, start + '&confirm=DELETE')).status).toBe(403)
  expect(
    (await f.request(deletion + '/login', start, undefined, 'https://evil.example')).status,
  ).toBe(403)
  expect((await f.request(deletion + '/login', start + '&space=erase&space=erase')).status).toBe(
    400,
  )
  f.provider.did = other
  expect((await f.reauth()).status).toBe(403)
  expect(await f.db.get(keys.at(other))).toBeUndefined()
  f.provider.did = did
  const body = await f.confirmation()
  expect(await f.page()).toMatchObject({ confirming: true, erase: false })
  expect((await f.request('/reset', body)).status).toBe(403)
  expect((await f.request(deletion, body, undefined, 'https://evil.example')).status).toBe(403)
  expect((await f.request(deletion, body + '&csrf=again')).status).toBe(403)
  expect((await f.request(deletion, body + '&space=erase')).status).toBe(400)
  expect((await f.request(deletion, body + '&confirm=DELETE')).status).toBe(400)
  expect((await f.request(deletion, body.replace('DELETE', 'delete'))).status).toBe(400)
  const cancel = await f.request(deletion, body.replace('confirm=DELETE', 'cancel=yes'))
  expect(cancel.headers.get('location')).toBe('/settings')
  expect((await f.request(deletion, body)).status).toBe(403)
  expect(await f.db.get(keys.at(did))).toBeDefined()
  expect(f.provider.reads).toBe(0)
})

test('delete rejects a reset ticket, expired confirmation or changed account link', async () => {
  const reset = await fixture()
  expect((await reset.request(deletion, await reset.confirmation())).status).toBe(403)
  const f = await fixture(deletion)
  const first = await f.confirmation()
  const [ticket] = await f.db.liveKeys([keys.resetAuth.kind])
  await f.db.set(ticket, await f.db.get(ticket), -1)
  expect((await f.request(deletion, first)).status).toBe(403)
  const second = await f.confirmation()
  await createLink(f.db, did, origin, '1700000000000-abcdefghijklmnopqrstuv', hash('proof'))
  expect((await f.page()).confirming).toBe(false)
  expect((await f.request(deletion, second)).status).toBe(403)
  expect(await f.db.get(keys.link(did))).toBeDefined()
  expect(await f.db.get(keys.at(did))).toBeDefined()
})

test('local deletion removes grants, sessions, caches and settings without Space access', async () => {
  const f = await fixture(deletion)
  const { db } = f
  await createLink(db, did, origin, '1700000000000-abcdefghijklmnopqrstuv', hash('proof'))
  const old = await browserCookie(db, did, 'another')
  const unaffected = await browserCookie(db, other, 'other')
  await db.set(keys.at(other), { token: 'keep' })
  await db.set(keys.display(other), '@other')
  const device = 'a'.repeat(32)
  const neighbor = keys.commands(did + ':nested', device, '1')
  await db.set(neighbor, true)
  const owned = {
    [keys.display(did)]: '@owner',
    [keys.displayMiss(did)]: true,
    [keys.devices(did)]: {},
    [keys.commands(did, device, '1')]: true,
    [keys.deviceGrant(did, device)]: keys.session('desktop'),
    [keys.syncStatus(did)]: {},
    [keys.existing(did)]: true,
    [keys.unlock(hash('fixture'))]: 'secret',
    [keys.settingsNotice(hash('another'))]: { name: 'Firefox' },
    [keys.batch(hash(did), 'queued')]: true,
    [keys.session('desktop')]: { did },
    [keys.activity(keys.session('desktop'))]: 1,
    [keys.hawkGrant('token')]: keys.session('desktop'),
    [keys.mobileRefresh('mobile')]: { did, clientId: androidClient, sessionId: 'session' },
    [keys.mobileSession('session')]: 'mobile',
    [keys.mobileAccess('token')]: { id: 'mobile' },
    [keys.pairTransfer('receipt')]: 'session',
    [keys.qr('pending')]: { did },
    [keys.login('pending')]: { did },
    [keys.resetFlow(hash('reset-pending'))]: { did },
    [keys.state('pending')]: { appState: 'reset-pending' },
  }
  for (const [key, value] of Object.entries(owned)) await db.set(key, value)
  f.provider.scope = 'atproto'
  const body = await f.confirmation()
  expect(recentlyChecked(db, did)).toBe(true)
  const responses = await Promise.all([f.request(deletion, body), f.request(deletion, body)])
  expect(responses.map((r) => r.status).sort()).toEqual([200, 403])
  const success = responses.find((r) => r.ok)!
  expect(success.headers.get('set-cookie')).toMatch(/__Host-session=;.*Max-Age=0/)
  expect(await success.text()).toContain('left in your AT Space')
  expect(f.provider.reads).toBe(0)
  expect(f.records.size).toBe(4)
  for (const key of [...Object.keys(owned), keys.link(did), keys.at(did), keys.resetAt(did)])
    expect(await db.get(key), key).toBeUndefined()
  expect(recentlyChecked(db, did)).toBe(false)
  expect((await f.request('/begin', '{}', old)).status).toBe(403)
  expect((await f.request('/begin', '{}', unaffected)).status).toBe(200)
  expect(await db.get(keys.at(other))).toEqual({ token: 'keep' })
  expect(await db.get(keys.display(other))).toBe('@other')
  expect(await db.get(neighbor)).toBe(true)
  await db.set(keys.state('old'), { appState: 'old-flow' })
  await db.set(keys.loginFlow(hash('old-flow')), { started: Date.now() - 1000 })
  expect((await f.request('/callback?state=old', undefined, '__Host-flow=old-flow')).status).toBe(
    403,
  )
  await expect(grantStore(db).set(did, { token: 'stale refresh' })).rejects.toThrow()
  expect(await db.get(keys.at(did))).toBeUndefined()
  await db.set(keys.state('new'), { appState: 'new-flow' })
  await db.set(keys.loginFlow(hash('new-flow')), {
    started: (await db.get(keys.deletedAt(hash(did)))) + 1,
    target: '/settings',
  })
  const fresh = await f.request('/callback?state=new', undefined, '__Host-flow=new-flow')
  expect(fresh.headers.get('location')).toBe('/settings')
  expect(await db.get(keys.at(did))).toMatchObject({ token: 'fresh' })
})

test('Space deletion checks grant and inventory, fences partial erasure and retries safely', async () => {
  const f = await fixture(deletion)
  const option = '&space=erase'
  f.provider.scope = 'atproto'
  const missing = await f.reauth(option)
  expect(missing.status).toBe(503)
  expect(await missing.text()).toContain('allow access to your personal Firefox Space')
  expect(f.provider.reads).toBe(0)
  f.provider.scope = scope
  const body = await f.confirmation(option)
  expect(await f.page()).toMatchObject({ confirming: true, erase: true })
  for (let i = 0; i < 230; i++) f.records.set('chunk-' + i, String(i))
  expect((await f.request(deletion, body)).status).toBe(409)
  expect(f.provider.writes).toBe(0)
  f.provider.fail = 2
  const failure = await f.request(deletion, await f.confirmation(option))
  expect(failure.headers.get('location')).toBe(deletion)
  f.rotate(failure)
  expect((await f.page()).pending).toBe(true)
  expect(f.records.has('generation')).toBe(true)
  expect((await f.request('/begin', '{}')).status).toBe(409)
  expect((await f.request(deletion + '/login', await f.csrf())).status).toBe(409)
  const success = await f.request(deletion, await f.confirmation(option))
  expect(await success.text()).toContain('were erased from your AT Space')
  expect(f.records.size).toBe(0)
  expect(await f.db.get(keys.resetPending(did))).toBeUndefined()
  expect(await f.db.get(keys.at(did))).toBeUndefined()
  expect((await f.request('/begin', '{}')).status).toBe(403)
})

test('reset needs a fresh matching sign-in, same origin, single-use CSRF and typed confirmation', async () => {
  const f = await fixture()
  expect((await f.request('/reset/login', '')).status).toBe(403)
  expect((await f.request('/reset', (await f.csrf()) + '&confirm=DELETE')).status).toBe(403)
  f.provider.did = other
  expect((await f.reauth()).status).toBe(403)
  f.provider.did = did
  f.provider.scope = 'atproto'
  expect((await f.reauth()).status).toBeGreaterThanOrEqual(400)
  f.provider.scope = scope
  const body = await f.confirmation()
  expect((await f.request('/reset', body, undefined, 'https://evil.example')).status).toBe(403)
  expect((await f.request('/reset', body.replace('DELETE', 'delete'))).status).toBe(400)
  expect((await f.request('/reset', 'confirm=DELETE')).status).toBe(403)
  expect(f.provider.writes).toBe(0)
  const responses = await Promise.all([f.request('/reset', body), f.request('/reset', body)])
  expect(responses.map((r) => r.status).sort()).toEqual([303, 403])
  expect(f.provider.writes).toBe(2)
  expect(f.records.size).toBe(0)
})

test('reset revokes even unindexed grants, browser flows and queued data; preserves mobile return', async () => {
  const f = await fixture()
  const { db } = f
  await createLink(db, did, origin, '1700000000000-abcdefghijklmnopqrstuv', hash('proof'))
  const old = await browserCookie(db, did, 'another')
  await db.set(keys.state('old'), { appState: 'old-flow' })
  await db.set(keys.loginFlow(hash('old-flow')), { started: Date.now() - 1000 })
  const unaffected = await browserCookie(db, other, 'other')
  await db.set(keys.session('other'), { did: other })
  const owned = {
    [keys.session('desktop')]: { did },
    [keys.mobileRefresh('mobile')]: { did, clientId: androidClient, sessionId: 'session' },
    [keys.mobileSession('session')]: 'mobile',
    [keys.hawkGrant('token')]: keys.session('desktop'),
    [keys.activity(keys.session('desktop'))]: 1,
    [keys.access('token')]: { id: 'desktop' },
    [keys.code('pending')]: { id: 'desktop' },
    [keys.mobileAccess('token')]: { id: 'mobile' },
    [keys.mobileCode('pending')]: { did, clientId: androidClient, sessionToken: 'ab'.repeat(32) },
    [keys.pairTransfer('pending')]: hash(sessionKeys('ab'.repeat(32)).id),
    [keys.qr('pending')]: { did },
    [keys.login('pending')]: { did },
    [keys.batch(hash(did), 'batch')]: true,
    [keys.devices(did)]: {},
    [keys.commands(did, 'a'.repeat(32), '0001')]: true,
    [keys.syncStatus(did)]: {},
    [keys.existing(did)]: true,
  }
  for (const [k, v] of Object.entries(owned)) await db.set(k, v)
  const response = await f.request('/reset', await f.confirmation())
  expect(response.headers.get('location')).toBe('/connect')
  f.rotate(response)
  for (const k of [...Object.keys(owned), keys.link(did)])
    expect(await db.get(k), k).toBeUndefined()
  expect((await f.request('/begin', '{}', old)).status).toBe(403)
  expect((await f.request('/callback?state=old', undefined, '__Host-flow=old-flow')).status).toBe(
    403,
  )
  expect((await f.request('/begin', '{}', unaffected)).status).toBe(200)
  expect(await db.get(keys.session('other'))).toEqual({ did: other })
  expect(await (await f.request('/api/connect')).json()).toMatchObject({
    linked: false,
    reset: true,
  })
  const begin = await (await f.request('/begin', '{}')).json()
  expect(begin).toMatchObject({ mobile })
  const finish = await f.request(
    '/finish',
    JSON.stringify({
      transaction: begin.transaction,
      challenge: mobile.code_challenge,
      kid: '1700000000001-abcdefghijklmnopqrstuv',
      proof: hash('new proof'),
      jwe: 'encrypted',
    }),
  )
  const { code } = await finish.json()
  expect(await db.get(keys.mobileCode(hash(code)))).toMatchObject({
    did,
    clientId: mobile.clientId,
  })
  expect(f.records.get('generation').digest).toMatch(/^[\w-]{43}$/)
})

test.each(['policy', 'collection', 'revision'])(
  'rejects changed %s before deleting',
  async (field) => {
    const f = await fixture()
    const body = await f.confirmation()
    if (field === 'revision') f.records.set('generation', 'changed')
    else if (field === 'collection') f.provider.collection = 'other.collection.name'
    else f.provider.policy = 'other.policy'
    expect((await f.request('/reset', body)).status).toBe(field === 'revision' ? 409 : 503)
    expect(f.provider.writes).toBe(0)
    expect(await f.db.get(keys.resetPending(did))).toBeUndefined()
  },
)

test.each([true, false])(
  'partial reset blocks relinking and retries via fresh login (ignored writes: %s)',
  async (ignore) => {
    const f = await fixture()
    for (let i = 0; i < 230; i++) f.records.set('chunk-' + i, String(i))
    f.provider.fail = ignore ? 0 : 2
    f.provider.ignore = ignore
    const failure = await f.request('/reset', await f.confirmation())
    expect(failure.headers.get('location')).toBe('/reset')
    expect(f.records.size).toBe(ignore ? 234 : 37)
    expect(f.records.has('generation')).toBe(true)
    f.rotate(failure)
    expect((await f.page()).pending).toBe(true)
    expect((await f.request('/begin', '{}')).status).toBe(409)
    expect(await (await f.request('/api/connect')).json()).toEqual({ redirect: '/reset' })
    f.provider.ignore = false
    const success = await f.request('/reset', await f.confirmation())
    expect(success.status).toBe(303)
    f.rotate(success)
    expect(f.records.size).toBe(0)
    expect(await (await f.request('/begin', '{}')).json()).toMatchObject({ mobile })
  },
)

test('reset inventory streams over 100k keys and 1000 cursors and rejects repeats', async () => {
  const { call } = await fixture()
  const size = 100_101
  const paged: Call = async (op, args: any) => {
    if (op !== 'listRecords') return call(op, args)
    const start = Number(args.cursor ?? 0)
    const end = Math.min(start + 100, size)
    return {
      records: Array.from({ length: end - start }, (_, i) => ({
        collection,
        rkey: `chunk-${start + i}`,
        cid: 'cid',
      })),
      cursor: end < size ? String(end) : undefined,
    }
  }
  const plan = await planReset(paged, did)
  expect(plan.records.size).toBe(size)
  expect(plan.records.has(`chunk-${size - 1}`)).toBe(true)
  plan.close()
  for (const repeat of ['cursor', 'key']) {
    let page = 0
    const invalid: Call = async (op, args) => {
      if (op !== 'listRecords') return call(op, args)
      page++
      return {
        records: [{ collection, rkey: repeat === 'key' ? 'key' : `key${page}`, cid: 'cid' }],
        cursor: repeat === 'cursor' ? 'same' : String(page),
      }
    }
    await expect(planReset(invalid, did)).rejects.toMatchObject({ status: 503 })
    expect(page).toBe(2)
  }
})

test('a late staging upload leaves a fenced, resumable reset even after DB loss', async () => {
  const { call, records, db } = await fixture()
  const plan = await planReset(call, did)
  records.set('chunk-late', 'late')
  await expect(plan.erase()).rejects.toMatchObject({ status: 409 })
  expect(records.has('chunk-late')).toBe(true)
  expect(records.has('generation')).toBe(true)
  expect(records.has(head)).toBe(false)
  await db.close()
  await expect(verifyGeneration(call, did, kid, proof, 'initialize')).rejects.toMatchObject({
    status: 409,
  })
  await (await planReset(call, did)).erase()
  expect(records.size).toBe(0)
})

test.each(['marker-only', 'numbered guard', 'no sentinel'])(
  'an unlinked owner gets offline erase instructions for legacy %s after fresh confirmation',
  async (kind) => {
    const f = await fixture()
    const generation = f.records.get('generation')
    const current = f.records.get(head)
    f.records.clear()
    f.records.set('generation', generation)
    if (kind !== 'marker-only') {
      f.records.set(head, { ...current, format: 2, version: 3 })
      f.records.set(`${head}-3`, { version: 3 })
      if (kind === 'numbered guard') f.records.set(`${head}-1`, { version: 1 })
    }
    const original = structuredClone(f.records)
    const body = await f.confirmation()
    const response = await f.request('/reset', body)
    expect(response.status).toBe(409)
    expect(await response.text()).toContain('owner-authorized offline erase')
    expect(f.provider.writes).toBe(0)
    expect(f.records).toEqual(original)
    expect(await f.db.get(keys.resetPending(did))).toBeUndefined()
    expect((await f.request('/reset', body)).status).toBe(403)
  },
)

test('reset refuses a missing or foreign guard, head, or substituted generation', async () => {
  const { call, records, provider } = await fixture()
  const initial = new Map(records)
  const guard = `guard-${owner}-${records.get(head).prefix}`
  for (const key of [head, guard, `${head}-1`]) {
    records.delete(key)
    await expect((await planReset(call, did)).erase()).rejects.toMatchObject({ status: 409 })
    records.set(key, initial.get(key))
  }
  records.set(`head-${hash('other')}`, records.get(head))
  await expect((await planReset(call, did)).erase()).rejects.toMatchObject({ status: 409 })
  records.delete(`head-${hash('other')}`)
  expect(provider.writes).toBe(0)
  provider.fail = 2
  await expect((await planReset(call, did)).erase()).rejects.toThrow('offline')
  records.set('generation', { ...records.get('generation'), digest: hash('other') })
  await expect((await planReset(call, did)).erase()).rejects.toMatchObject({ status: 409 })
  expect(provider.writes).toBe(2)
})

test('delayed reset transactions and passkey writes cannot touch a replacement generation', async () => {
  const { call, records } = await fixture()
  const stale = await openPasskeys(
    call,
    did,
    origin,
    await verifyGeneration(call, did, kid, proof, 'existing'),
  )
  stale.entries.push({
    name: 'Stale',
    envelope: {
      id: 'YQ',
      salt: hash('salt'),
      iv: 'a'.repeat(16),
      ciphertext: Buffer.alloc(116).toString('base64url'),
    },
  })
  const held: any[] = []
  const capture: Call = async (op, args, missing) => {
    if (op === 'applyWrites') held.push(args)
    return call(op, args, missing)
  }
  await (await planReset(capture, did)).erase()
  expect(held).toHaveLength(2)
  await verifyGeneration(call, did, kid, proof, 'initialize')
  const replacement = structuredClone(records)
  await expect(stale.commit()).rejects.toThrow('conflict')
  for (const args of held) await expect(call('applyWrites', args)).rejects.toThrow('conflict')
  expect(records).toEqual(replacement)
})
