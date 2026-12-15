import { keys } from '../src/core/keys.ts'
import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { test } from 'vitest'
// @ts-expect-error Browser entrypoint is plain JS.
import { derive } from '../src/client/keys.js'
import { hash, mac, random, sessionKeys } from '../src/core/crypto.ts'
import { now } from '../src/core/time.ts'
import { desktopClient } from '../src/firefox/identity.ts'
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

test('only AT identity, recovery key and Space are needed for authenticated storage on another host', async () => {
  const first = await installation('https://first.example')
  const saved = recovery()
  const old = await connect(first, saved)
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
    const restored = JSON.parse(record.payload)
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
    assert.equal(
      Buffer.concat([decipher.update(restored.ciphertext, 'base64'), decipher.final()]).toString(),
      plaintext,
    )
  } finally {
    await second.db.close()
  }
})
