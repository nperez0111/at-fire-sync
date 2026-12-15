import { keys } from '../src/core/keys.ts'
import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { test } from 'vitest'
// @ts-expect-error Browser entrypoint is plain JS.
import { derive } from '../src/client/keys.js'
import { hash, mac, random, sessionKeys } from '../src/core/crypto.ts'
import { now } from '../src/core/time.ts'
import { desktopClient } from '../src/firefox/identity.ts'
import { grantStore } from '../src/oauth/client.ts'
import { pageHeaders, result } from './app.ts'
import { did, installation } from './desktop-space.ts'

type Server = Awaited<ReturnType<typeof installation>>
const recovery = () => '1700000000000-' + randomBytes(64).toString('base64url')

async function connect({ app, cookie, origin }: Server, key: string) {
  const { kid, proof } = await derive(/^(\d{13})-([\w-]{86})$/.exec(key))
  const post = async (path: string, data: object, authorization = '') =>
    result(
      await app.request(path, {
        method: 'POST',
        headers: { ...pageHeaders(origin, did, cookie), authorization },
        body: JSON.stringify(data),
      }),
    )
  const { transaction } = await post('/begin', {})
  const verifier = random()
  const { code, sessionToken } = await post('/finish', {
    transaction,
    kid,
    proof,
    challenge: hash(verifier),
    jwe: 'opaque-to-server',
  })
  const access = await post(
    '/v1/oauth/token',
    {
      client_id: desktopClient,
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
    },
    'Bearer fxs_' + sessionKeys(sessionToken).id,
  )
  const token = await result(
    await app.request('/1.0/sync/1.5', {
      headers: { authorization: 'Bearer ' + access.access_token, 'x-keyid': kid },
    }),
  )
  assert.equal(token.api_endpoint, `${origin}/1.5/${token.uid}`)
  return token
}

async function storage(
  { app, origin }: Server,
  token: { uid: number; key: string; id: string },
  payload?: string,
) {
  const method = payload ? 'PUT' : 'GET'
  const path = `/1.5/${token.uid}/storage/crypto/keys`
  const ts = now()
  const nonce = random()
  const signature = mac(
    token.key,
    `hawk.1.header\n${ts}\n${nonce}\n${method}\n${path}\n${new URL(origin).hostname}\n443\n\n\n`,
  )
  const authorization = `Hawk id="${token.id}", ts="${ts}", nonce="${nonce}", mac="${signature}"`
  return result(
    await app.request(path, {
      method,
      headers: { authorization },
      body: payload && JSON.stringify({ payload }),
    }),
  )
}

function encryptedKeys(saved: string) {
  // Firefox encrypts crypto/keys under the two halves of the Sync key.
  const syncKey = Buffer.from(saved.slice(14), 'base64url')
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', syncKey.subarray(0, 32), iv)
  const plaintext = JSON.stringify({
    id: 'keys',
    default: [randomBytes(32).toString('base64'), randomBytes(32).toString('base64')],
    collections: {},
  })
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]).toString('base64')
  const hmac = createHmac('sha256', syncKey.subarray(32)).update(ciphertext).digest('hex')
  const payload = JSON.stringify({ ciphertext, IV: iv.toString('base64'), hmac })
  return { payload, plaintext }
}

function decryptKeys(saved: string, payload: string) {
  const restored = JSON.parse(payload)
  const recovered = Buffer.from(saved.slice(14), 'base64url')
  assert.equal(
    createHmac('sha256', recovered.subarray(32)).update(restored.ciphertext).digest('hex'),
    restored.hmac,
  )
  const decipher = createDecipheriv(
    'aes-256-cbc',
    recovered.subarray(0, 32),
    Buffer.from(restored.IV, 'base64'),
  )
  return Buffer.concat([
    decipher.update(restored.ciphertext, 'base64'),
    decipher.final(),
  ]).toString()
}

test('only AT identity, recovery key and Space are needed for authenticated storage on another host', async () => {
  const first = await installation('https://first.example')
  const saved = recovery()
  const old = await connect(first, saved)
  const { payload, plaintext } = encryptedKeys(saved)
  const modified = await storage(first, old, payload)
  await first.db.close()

  const space = JSON.stringify([...first.records])
  const second = await installation('https://second.example', space)
  try {
    await assert.rejects(connect(second, recovery()), { status: 409 })
    assert.equal(await second.db.get(keys.link(did)), undefined)
    assert.deepEqual(
      await second.db.liveKeys([
        keys.session.kind,
        keys.code.kind,
        keys.onboarding.kind,
        keys.unlock.kind,
      ]),
      [],
    )
    assert.equal(JSON.stringify([...second.records]), space)
    const fresh = await connect(second, saved)
    assert.equal(fresh.uid, old.uid)
    await assert.rejects(storage(second, old), { status: 401 })
    await assert.rejects(storage(second, { ...fresh, key: old.key }), { status: 401 })
    const record = await storage(second, fresh)
    assert.deepEqual(record, { id: 'keys', payload, modified })
    assert.equal(decryptKeys(saved, record.payload), plaintext)
  } finally {
    await second.db.close()
  }
})

test('after local deletion, fresh authorization and the original key recover retained Space data', async () => {
  const server = await installation('https://sync.example')
  const { app, db, oauth, origin, records } = server
  try {
    const saved = recovery()
    const old = await connect(server, saved)
    const { payload, plaintext } = encryptedKeys(saved)
    const modified = await storage(server, old, payload)
    const space = JSON.stringify([...records])

    // Simulate the provider's state and grant writes for both OAuth round trips.
    const callback = oauth.callback.bind(oauth)
    Object.assign(oauth, {
      async authorize(_account: string, { state }: { state: string }) {
        await db.set(keys.state('provider'), { appState: state })
        return new URL('https://auth.example')
      },
      async callback(params: URLSearchParams) {
        await db.del(keys.state('provider'))
        await grantStore(db).set(did, { token: random() })
        return callback(params)
      },
    })
    const deletion = '/settings/delete'
    async function csrf() {
      const page = await app.request(deletion, { headers: { cookie: server.cookie } })
      return 'csrf=' + (await page.text()).match(/name="csrf" value="(\w+)"/)![1]
    }
    function post(path: string, body: string) {
      return app.request(path, {
        method: 'POST',
        headers: { origin, cookie: server.cookie, accept: 'text/html' },
        body,
      })
    }
    async function authorize(start: Response, target: string) {
      assert.equal(start.status, 303)
      const flow = start.headers.get('set-cookie')!.split(';')[0]
      const response = await app.request('/callback?state=provider', {
        headers: { cookie: [server.cookie, flow].filter(Boolean).join('; ') },
      })
      assert.equal(response.headers.get('location'), target)
      server.cookie = response.headers.get('set-cookie')!.match(/__Host-session=[^;]+/)![0]
      assert.ok(await db.get(keys.at(did)))
    }
    await authorize(await post(deletion + '/login', await csrf()), deletion)
    const deleted = await post(deletion, (await csrf()) + '&confirm=DELETE')
    assert.equal(deleted.status, 200)
    assert.equal(await db.get(keys.at(did)), undefined)
    assert.equal(await db.get(keys.link(did)), undefined)
    assert.equal(JSON.stringify([...records]), space)
    await assert.rejects(storage(server, old), { status: 401 })

    server.cookie = ''
    // Login must start strictly after the deletion timestamp.
    await new Promise((resolve) => setTimeout(resolve, 2))
    await authorize(await post('/login', 'handle=owner.example'), '/connect')
    await assert.rejects(connect(server, recovery()), { status: 409 })
    assert.equal(JSON.stringify([...records]), space)
    const fresh = await connect(server, saved)
    await assert.rejects(storage(server, old), { status: 401 })
    const record = await storage(server, fresh)
    assert.deepEqual(record, { id: 'keys', payload, modified })
    assert.equal(decryptKeys(saved, record.payload), plaintext)
  } finally {
    await db.close()
  }
})
