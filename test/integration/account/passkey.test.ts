import { keys } from '../../../src/core/keys.ts'
import { expect, test, vi } from 'vitest'
import { derive } from '../../../src/client/keys.js'
import { register, unlock, wrap } from '../../../src/client/passkey.js'
import { hash, mac, random } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { authorization, grantStore } from '../../../src/oauth/client.ts'
import { verifyGeneration } from '../../../src/space/generation.ts'
import type { Call } from '../../../src/space/remote.ts'
import { planReset } from '../../../src/space/reset.ts'
import { collection, ref } from '../../../src/space/personal.ts'
import { browserCookie, pageHeaders, result, testApp } from '../../support/app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://sync.example.org'
const kid = '1700000000000-' + hash('key').slice(0, 22)
const proof = hash('proof')
const bytes = (size: number) => Buffer.alloc(size, 255).toString('base64url')
const envelope = { id: bytes(1), salt: bytes(32), iv: bytes(12), ciphertext: bytes(116) }
const save = { did, kid, proof, envelope, name: 'Laptop' }
const remove = { did, kid, proof, id: envelope.id, confirmLast: false }
const rename = { did, kid, proof, id: envelope.id, name: 'Office' }

function personalSpace() {
  const records = new Map<string, any>()
  const provider = { exists: true, onRead: async () => {} }
  const call: Call = async (op, args: any) => {
    expect(args.space).toBe(ref(did))
    expect(JSON.stringify(args)).not.toContain(proof)
    if (op === 'getSpace')
      return provider.exists
        ? { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
        : null
    expect(args.repo).toBe(did)
    if (op === 'applyWrites') {
      for (const w of args.writes) {
        expect(w.collection).toBe(collection)
        if (w.$type === 'com.atproto.space.applyWrites#create') {
          expect(records.has(w.rkey)).toBe(false)
          records.set(w.rkey, w.value)
        } else if (w.$type === 'com.atproto.space.applyWrites#update') {
          expect(records.has(w.rkey)).toBe(true)
          records.set(w.rkey, w.value)
        } else {
          expect(w.$type).toBe('com.atproto.space.applyWrites#delete')
          records.delete(w.rkey)
        }
      }
      return {}
    }
    expect(args.collection).toBe(collection)
    if (op === 'listRecords')
      return { records: [...records.keys()].map((rkey) => ({ rkey, collection, cid: hash(rkey) })) }
    expect(op).toBe('getRecord')
    await provider.onRead()
    return records.has(args.rkey) ? { value: records.get(args.rkey) } : null
  }
  return { records, provider, call }
}

async function fixture() {
  const db = new Store(':memory:')
  const { records, provider, call } = personalSpace()
  await verifyGeneration(call, did, kid, proof, 'initialize')
  await createLink(db, did, origin, kid, proof)
  const cookie = await browserCookie(db, did)
  function client(site: string) {
    const app = testApp(db, site, { getRemote: async () => call })
    return (action: string, body: unknown = {}, headers = {}) =>
      app.request('/passkey/' + action, {
        method: 'POST',
        headers: {
          ...pageHeaders(site, did, cookie),
          'content-type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(body),
      })
  }
  return { db, records, provider, call, client, post: client(origin) }
}

test('stale account pages cannot start flows, unlock keys or access passkeys', async () => {
  const { db, call } = await fixture()
  let remoteCalls = 0
  const app = testApp(db, origin, {
    getRemote: async () => {
      remoteCalls++
      return call
    },
  })
  const cookie = await browserCookie(db, did)
  async function bindingFor(path: string) {
    const page = await (await app.request('/api' + path, { headers: { cookie } })).json()
    expect(JSON.stringify(page)).not.toContain(hash('fixture'))
    expect(page.binding).toBe(pageHeaders(origin, did, cookie)['x-account-binding'])
    return page.binding
  }
  const connect = await bindingFor('/connect')
  const pair = await bindingFor('/pair')
  const recovery = await bindingFor('/settings/recovery')
  const post = (path: string, body: object, session: string, binding?: string) =>
    app.request(path, {
      method: 'POST',
      headers: {
        origin,
        cookie: session,
        'content-type': 'application/json',
        ...(binding && { 'x-account-binding': binding }),
      },
      body: JSON.stringify(body),
    })
  expect((await post('/passkey/check', {}, cookie, recovery)).status).toBe(200)
  const actions = [
    ['/begin', {}, connect],
    ['/pair/start', { kid, proof }, pair],
    ['/session-key', {}, pair],
    ['/passkey/load', {}, connect],
    ['/passkey/load', {}, pair],
    ['/passkey/load', {}, recovery],
    ['/passkey/check', {}, recovery],
    ['/passkey/save', save, recovery],
    ['/passkey/rename', rename, recovery],
    ['/passkey/remove', remove, recovery],
  ] as const
  for (const [path, body] of actions) {
    expect((await post(path, body, cookie)).status, path).toBe(403)
  }
  const other = 'did:plc:other'
  await createLink(db, other, origin, kid, proof)
  // Even identical recovery keys must not allow a tab to follow the cookie.
  for (const [account, sid] of [
    [did, 'new-session'],
    [other, 'fixture'],
  ]) {
    const changed = await browserCookie(db, account, sid)
    await db.set(keys.unlock(hash(sid)), 'unlocked', 900)
    for (const [path, body, binding] of actions) {
      expect((await post(path, body, changed, binding)).status, path).toBe(403)
    }
    expect(await db.get(keys.unlock(hash(sid)))).toBe('unlocked')
  }
  expect(remoteCalls).toBe(0)
  expect(await db.liveKeys([keys.login.kind, keys.qr.kind])).toEqual([])
})

test('first login creates the generation and guarded head without enrolling a passkey', async () => {
  const { db, records, call } = await fixture()
  await db.del(keys.link(did))
  records.clear()
  const cookie = await browserCookie(db, did)
  const writes: unknown[] = []
  const remote: Call = async (op, args, missing) => {
    if (op === 'applyWrites') writes.push(args.writes)
    return call(op, args, missing)
  }
  const app = testApp(db, origin, { getRemote: async () => remote })
  const post = (path: string, data: object) =>
    app.request(path, {
      method: 'POST',
      headers: { ...pageHeaders(origin, did, cookie), 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
  const { transaction } = await (await post('/begin', {})).json()
  expect(
    (await post('/finish', { transaction, kid, proof, jwe: 'encrypted', challenge: hash('pkce') }))
      .status,
  ).toBe(200)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toHaveLength(4)
  expect(await (await post('/passkey/load', {})).json()).toEqual({ did, entries: [] })
})

test('same-origin passkey restores the existing generation after server database loss', async () => {
  const { records, call } = personalSpace()
  const rawId = crypto.getRandomValues(new Uint8Array(32))
  const secret = random()
  const credentials = {
    create: async () => ({ rawId, getClientExtensionResults: () => ({ prf: { enabled: true } }) }),
    get: vi.fn(async ({ publicKey }) => {
      expect(publicKey.allowCredentials[0].id).toEqual(rawId)
      const salt = Buffer.from(publicKey.extensions.prf.eval.first).toString('base64url')
      const first = Uint8Array.from(Buffer.from(mac(secret, salt), 'base64')).buffer
      return {
        id: Buffer.from(rawId).toString('base64url'),
        getClientExtensionResults: () => ({ prf: { results: { first } } }),
      }
    }),
  }

  async function authorize(db: Store) {
    const grants = grantStore(db)
    const tokenSet = { sub: did, access_token: random() }
    await authorization.run({ started: Date.now() }, () => grants.set(did, { tokenSet }))
    const cookie = await browserCookie(db, did, random())
    const app = testApp(db, origin, {
      getRemote: async (_, account) => {
        expect((await grants.get(account))?.tokenSet).toEqual(tokenSet)
        return call
      },
    })
    async function post(path: string, body = {}) {
      return result(
        await app.request(path, {
          method: 'POST',
          headers: { ...pageHeaders(origin, did, cookie), 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      )
    }
    async function connect(recovery: string) {
      const { kid, proof } = await derive(/^(\d{13})-([\w-]{86})$/.exec(recovery))
      const { transaction } = await post('/begin')
      const login = await post('/finish', {
        transaction,
        kid,
        proof,
        challenge: hash('pkce'),
        jwe: 'encrypted',
      })
      expect(login.sessionToken).toBeTruthy()
      return { kid, proof }
    }
    return { post, connect }
  }

  vi.stubGlobal('location', { origin })
  vi.stubGlobal('navigator', { credentials })
  try {
    const original = new Store(':memory:')
    const recovery = '1700000000000-' + bytes(64)
    const first = await authorize(original)
    const binding = await first.connect(recovery)
    const envelope = await wrap(did, await register(did), recovery)
    await first.post('/passkey/save', { did, ...binding, envelope, name: 'Laptop' })
    const previous = await original.get(keys.link(did))
    const saved = structuredClone(records)
    await original.close()

    const replacement = new Store(':memory:')
    const fresh = await authorize(replacement)
    const recovered = await unlock(await fresh.post('/passkey/load'))
    expect(credentials.get).toHaveBeenCalledTimes(2)
    expect(recovered).toBe(recovery)
    expect(await replacement.get(keys.link(did))).toBeUndefined()
    expect(await fresh.connect(recovered)).toEqual(binding)
    const restored = await replacement.get(keys.link(did))
    expect(restored.generation).toBe(previous.generation)
    expect(restored.secret).not.toBe(previous.secret)
    expect(records).toEqual(saved)
    await replacement.close()
  } finally {
    vi.unstubAllGlobals()
  }
})

test('named passkeys are independently managed, origin-bound and erased with the Space', async () => {
  const { db, post, client, records, call } = await fixture()
  expect(await (await post('load')).json()).toEqual({ did, entries: [] })
  const other = { ...save, name: 'Phone', envelope: { ...envelope, id: bytes(1023) } }
  const [first, second] = await Promise.all([post('save', save), post('save', other)])
  expect(await first.json()).toEqual({ ok: true })
  expect(second.status).toBe(200)
  expect((await post('save', { ...save, name: 'Duplicate' })).status).toBe(409)
  expect((await post('rename', { ...rename, name: 'phone' })).status).toBe(409)
  expect((await post('rename', rename)).status).toBe(200)
  expect(records.size).toBe(5)
  await db.del(keys.link(did))
  expect(await (await post('load')).json()).toEqual({
    did,
    entries: [
      { name: 'Office', envelope },
      { name: 'Phone', envelope: other.envelope },
    ],
  })
  const another = client('https://other.example.org')
  expect(await (await another('load')).json()).toEqual({ did, entries: [] })
  await createLink(db, did, origin, kid, proof)
  expect((await post('remove', { ...remove, id: bytes(2) })).status).toBe(409)
  const last = { ...remove, id: other.envelope.id }
  const results = await Promise.all([post('remove', remove), post('remove', last)])
  expect(results.map((r) => r.status)).toEqual([200, 409])
  expect(await (await post('load')).json()).toEqual({
    did,
    entries: [{ name: 'Phone', envelope: other.envelope }],
  })
  expect((await post('remove', { ...last, confirmLast: true })).status).toBe(200)
  expect(await (await post('load')).json()).toEqual({ did, entries: [] })
  expect((await post('save', other)).status).toBe(200)
  await (await planReset(call, did)).erase()
  expect(records.size).toBe(0)
})

test('passkey names and list size are bounded', async () => {
  const { post } = await fixture()
  for (const name of ['', '   ', 'x'.repeat(49), 'name\n']) {
    expect((await post('save', { ...save, name })).status).toBe(400)
  }
  for (let i = 1; i <= 11; i++) {
    const result = await post('save', {
      ...save,
      name: `Key ${i}`,
      envelope: { ...envelope, id: bytes(i) },
    })
    expect(result.status).toBe(i <= 10 ? 200 : 409)
  }
  expect((await (await post('load')).json()).entries).toHaveLength(10)
})

test('every action requires a current same-origin browser and respects the reset fence', async () => {
  const { db, post } = await fixture()
  for (const [action, body] of Object.entries({ load: {}, save, rename, remove })) {
    expect((await post(action, body, { cookie: '' })).status).toBe(403)
    expect((await post(action, body, { origin: 'https://other.example.org' })).status).toBe(403)
    await db.set(keys.resetPending(did), true)
    expect((await post(action, body)).status).toBe(409)
    await db.del(keys.resetPending(did))
  }
})

test('writes need matching local and remote proof and cannot bootstrap a generation', async () => {
  const { db, records, post, provider } = await fixture()
  for (const [action, body] of Object.entries({ save, remove })) {
    if (action === 'remove') expect((await post('save', save)).status).toBe(200)
    expect((await post(action, { ...body, did: 'did:plc:other' })).status).toBe(403)
    expect((await post(action, { ...body, proof: hash('wrong') })).status).toBe(409)
    await db.del(keys.link(did))
    expect((await post(action, body)).status).toBe(409)
    await createLink(db, did, origin, kid, proof)
    const generation = records.get('generation')
    records.set('generation', { ...generation, digest: hash('other') })
    expect((await post(action, body)).status).toBe(409)
    records.delete('generation')
    expect((await post(action, body)).status).toBe(409)
    expect(records.size).toBe(action === 'save' ? 3 : 4)
    records.set('generation', generation)
  }
  provider.exists = false
  expect(await (await post('load')).json()).toEqual({ did, entries: [] })
  expect((await post('save', save)).status).toBe(409)
})

test('logout during remote reads fences writes and disclosure', async () => {
  const { db, post, provider, records } = await fixture()
  provider.onRead = () => db.del(keys.browser(hash('fixture')))
  expect((await post('save', save)).status).toBe(403)
  expect(records.size).toBe(4)
  await browserCookie(db, did)
  expect((await post('load')).status).toBe(403)
})

test('only canonical, exact-size envelopes cross the API in either direction', async () => {
  const { post, records } = await fixture()
  expect((await post('load', [])).status).toBe(400)
  expect((await post('load', { proof })).status).toBe(400)
  expect((await post('save', { ...save, extra: true })).status).toBe(400)
  for (const change of [
    { id: '' },
    { id: bytes(1024) },
    { id: '_x' },
    { id: '/w' },
    { salt: bytes(31) },
    { salt: bytes(32) + '=' },
    { iv: bytes(13) },
    { ciphertext: bytes(115) },
    { ciphertext: null },
    { extra: true },
  ]) {
    const body = { ...save, envelope: { ...envelope, ...change } }
    expect((await post('save', body)).status).toBe(400)
  }
  expect((await post('save', save)).status).toBe(200)
  const stored = [...records.values()].find((value) => value.entries)
  stored.entries[0].envelope.id = '_x'
  expect((await post('load')).status).toBe(503)
  stored.entries[0].envelope.id = envelope.id
  stored.version = 99
  expect((await post('load')).status).toBe(503)
})
