import { expect, test } from 'vitest'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { createLink } from '../src/firefox/link.ts'
import type { Service } from '../src/app/service.ts'
import { collection, ref, scope } from '../src/storage/spaces.ts'
import type { Call } from '../src/storage/remote.ts'
import { browserCookie, testApp } from './app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://sync.example.org'
const other = 'did:plc:other'
const ios = { platform: 'android', code_challenge: hash('pkce'), clientId: 'native' }

function fixture() {
  const db = new Store(':memory:')
  const records = new Map([
    ['generation', 'first'],
    ['head', 'second'],
  ])
  const provider = {
    did,
    scope,
    policy: 'com.atproto.personalspace.policy',
    collection,
    fail: 0,
    ignore: false,
    writes: 0,
  }
  const call: Call = async (op, args: any) => {
    expect(args.space).toBe(ref(did))
    if (op === 'getSpace') return { space: args.space, policy: { $type: provider.policy } }
    expect(args.repo).toBe(did)
    if (op === 'getRecord') return null
    if (op === 'listRecords') {
      expect(args.collection).toBe(collection)
      expect(args.excludeValues).toBe(true)
      const start = Number(args.cursor || 0)
      const end = start + Math.min(args.limit, 80)
      return {
        records: [...records]
          .slice(start, end)
          .map(([rkey, cid]) => ({ rkey, cid, collection: provider.collection })),
        cursor: records.size > end ? String(end) : undefined,
      }
    }
    expect(op).toBe('applyWrites')
    if (args.writes[0].$type === 'com.atproto.space.applyWrites#create') {
      expect(records.size).toBe(0)
      expect(args.writes[0].rkey).toBe('generation')
      records.set('generation', args.writes[0].value.digest)
      return {}
    }
    provider.writes++
    expect(args.writes.length).toBeLessThanOrEqual(200)
    if (provider.fail === provider.writes) throw Error('provider offline')
    for (const w of args.writes) {
      expect(w.collection).toBe(collection)
      expect(w.$type).toBe('com.atproto.space.applyWrites#delete')
      if (!provider.ignore) records.delete(w.rkey)
    }
    return {}
  }
  const oauth = {
    authorize(account: string, options: { state: string; prompt: string; scope: string }) {
      expect(account).toBe(did)
      expect(options.prompt).toBe('login')
      expect(options.scope).toBe(scope)
      db.set('state:fixture', { appState: options.state })
      return new URL('https://auth.example.org')
    },
    callback: async () => ({
      session: { did: provider.did, getTokenInfo: async () => ({ scope: provider.scope }) },
    }),
  } as unknown as Service['oauth']
  const app = testApp(db, origin, { oauth, getRemote: async () => call })
  let cookie = browserCookie(db, did)
  db.set('ios-browser:' + hash('fixture'), ios)
  function request(path: string, body?: string, session = cookie, source = origin) {
    return app.request(path, {
      headers: { cookie: session, origin: source },
      method: body === undefined ? 'GET' : 'POST',
      body,
    })
  }
  function rotate(response: Response) {
    cookie = response.headers.get('set-cookie')!.split(';')[0]
  }
  async function csrf() {
    const text = await (await request('/reset')).text()
    return 'csrf=' + text.match(/name="csrf" value="(\w+)"/)![1]
  }
  async function reauth() {
    const login = await request('/reset/login', await csrf())
    expect(login.status).toBe(303)
    const flow = login.headers.get('set-cookie')!.split(';')[0]
    return request('/callback?state=fixture', undefined, cookie + '; ' + flow)
  }
  async function confirmation() {
    const response = await reauth()
    expect(response.headers.get('location')).toBe('/reset')
    rotate(response)
    return (await csrf()) + '&confirm=DELETE'
  }
  return { db, records, provider, request, rotate, csrf, reauth, confirmation }
}

test('reset needs a fresh matching sign-in, same origin, single-use CSRF and typed confirmation', async () => {
  const f = fixture()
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
  expect(f.provider.writes).toBe(1)
  expect(f.records.size).toBe(0)
})

test('reset revokes even unindexed grants, browser flows and queued data; preserves mobile return', async () => {
  const f = fixture()
  const { db } = f
  createLink(db, did, origin, '1700000000000-abcdefghijklmnopqrstuv', hash('proof'))
  const old = browserCookie(db, did, 'another')
  db.set('state:old', { appState: 'old-flow' })
  db.set('login-start:' + hash('old-flow'), Date.now() - 1000)
  const unaffected = browserCookie(db, other, 'other')
  db.set('session:other', { did: other })
  const owned = {
    'session:desktop': { did },
    'ios-refresh:mobile': { did },
    'ios-session:session': 'mobile',
    'hawk-grant:token': 'session:desktop',
    'activity:session:desktop': 1,
    'access:token': { id: 'desktop' },
    'code:pending': { id: 'desktop' },
    'ios-access:token': { id: 'mobile' },
    'ios-code:pending': { did },
    'qr:pending': { did },
    'login:pending': { did },
    ['batch:' + hash(did) + ':batch']: true,
    ['devices:' + did]: {},
    ['commands:' + did + ':' + 'a'.repeat(32) + ':0001']: true,
    ['sync-status:' + did]: {},
    ['existing:' + did]: true,
  }
  for (const [k, v] of Object.entries(owned)) db.set(k, v)
  const response = await f.request('/reset', await f.confirmation())
  expect(response.headers.get('location')).toBe('/connect')
  f.rotate(response)
  for (const k of [...Object.keys(owned), 'link:' + did]) expect(db.get(k), k).toBeUndefined()
  expect((await f.request('/begin', '{}', old)).status).toBe(403)
  expect((await f.request('/callback?state=old', undefined, '__Host-flow=old-flow')).status).toBe(
    403,
  )
  expect((await f.request('/begin', '{}', unaffected)).status).toBe(200)
  expect(db.get('session:other')).toEqual({ did: other })
  expect(await (await f.request('/connect')).text()).toContain('autocomplete="new-password"')
  const begin = await (await f.request('/begin', '{}')).json()
  expect(begin).toMatchObject({ ios })
  const finish = await f.request(
    '/finish',
    JSON.stringify({
      transaction: begin.transaction,
      challenge: ios.code_challenge,
      kid: '1700000000001-abcdefghijklmnopqrstuv',
      proof: hash('new proof'),
      jwe: 'encrypted',
    }),
  )
  const { code } = await finish.json()
  expect(db.get('ios-code:' + hash(code))).toMatchObject({ did, clientId: ios.clientId })
  expect(f.records.get('generation')).toMatch(/^[\w-]{43}$/)
})

test.each(['policy', 'collection', 'revision'])(
  'rejects changed %s before deleting',
  async (field) => {
    const f = fixture()
    const body = await f.confirmation()
    if (field === 'revision') f.records.set('generation', 'changed')
    else if (field === 'collection') f.provider.collection = 'other.collection.name'
    else f.provider.policy = 'other.policy'
    expect((await f.request('/reset', body)).status).toBe(field === 'revision' ? 409 : 503)
    expect(f.provider.writes).toBe(0)
    expect(f.db.get('reset-pending:' + did)).toBeUndefined()
  },
)

test.each([true, false])(
  'partial reset blocks relinking and retries via fresh login (ignored writes: %s)',
  async (ignore) => {
    const f = fixture()
    for (let i = 0; i < 230; i++) f.records.set('chunk-' + i, String(i))
    f.provider.fail = ignore ? 0 : 2
    f.provider.ignore = ignore
    const failure = await f.request('/reset', await f.confirmation())
    expect(failure.headers.get('location')).toBe('/reset')
    expect(f.records.size).toBe(ignore ? 232 : 32)
    expect(f.records.has('generation')).toBe(true)
    f.rotate(failure)
    expect(await (await f.request('/reset')).text()).toContain('Reset is incomplete')
    expect((await f.request('/begin', '{}')).status).toBe(409)
    expect((await f.request('/connect')).headers.get('location')).toBe('/reset')
    f.provider.ignore = false
    const success = await f.request('/reset', await f.confirmation())
    expect(success.status).toBe(303)
    f.rotate(success)
    expect(f.records.size).toBe(0)
    expect(await (await f.request('/begin', '{}')).json()).toMatchObject({ ios })
  },
)
