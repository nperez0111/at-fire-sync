import { keys } from '../../../src/core/keys.ts'
import { marker } from '../../support/generation.ts'
import { test, expect } from 'vitest'
import { generateKeyPair, exportJWK } from 'jose'
import { browserCookie, pageHeaders, result, testApp } from '../../support/app.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { androidClient } from '../../../src/firefox/identity.ts'
import { iosClient, sessionScope } from '../../../src/firefox/native.ts'
import { hash, random } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'

test.each([iosClient, androidClient])(
  'Settings scan is single-claim, desktop-approved and bound to native PKCE for %s',
  async (client_id) => {
    const db = new Store(':memory:')
    const origin = 'https://sync.example',
      browser = random(),
      did = 'did:plc:test'
    const kid = '1700000000000-abcdefghijklmnopqrstuv',
      proof = hash('test')
    const cookie = await browserCookie(db, did, browser)
    let generation = marker(did, kid, hash('other'))
    const app = testApp(db, origin, {
      getRemote: async () => async (op, args) =>
        op === 'getSpace'
          ? { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
          : generation,
    })
    const link = await createLink(db, did, origin, kid, proof)
    const call = async (path: string, data: object, desktop = false): Promise<any> =>
      result(
        await app.request(path, {
          method: 'POST',
          body: JSON.stringify(data),
          headers: desktop ? pageHeaders(origin, did, cookie) : { origin },
        }),
      )
    const verifier = random()
    const { publicKey } = await generateKeyPair('ECDH-ES')
    const query = new URLSearchParams({
      client_id,
      context: 'oauth_webchannel_v1',
      state: random(),
      code_challenge: hash(verifier),
      code_challenge_method: 'S256',
      access_type: 'offline',
      keys_jwk: Buffer.from(JSON.stringify(await exportJWK(publicKey))).toString('base64url'),
      scope: `profile https://identity.mozilla.com/apps/oldsync ${sessionScope}`,
    }).toString()
    await expect(call('/pair/start', { kid, proof: random() }, true)).rejects.toMatchObject({
      status: 409,
    })
    await expect(call('/pair/start', { kid, proof }, true)).rejects.toMatchObject({ status: 409 })
    generation = marker(did, kid, proof)
    await db.set(keys.link(did), { ...link, generation: undefined })
    await expect(call('/pair/start', { kid, proof }, true)).rejects.toMatchObject({ status: 409 })
    await db.set(keys.link(did), link)
    const { id, key, remaining } = await call('/pair/start', { kid, proof }, true)
    expect(remaining).toBe(120)
    const channel = await db.get(keys.qr(id))
    expect(await call('/pair/status', { id }, true)).not.toHaveProperty('key')
    await db.set(keys.qr(id), { ...channel, expires: channel.expires - 100 }, 20)
    const renewed = await call('/pair/status', { id }, true)
    expect(renewed.remaining).toBe(120)
    expect(renewed.key).not.toBe(key)
    await expect(call('/pair/join', { id, key: random(), query })).rejects.toMatchObject({
      status: 403,
    })
    const overlap = client_id === iosClient
    const { ticket } = await call('/pair/join', { id, key: overlap ? key : renewed.key, query })
    await expect(
      call('/pair/join', { id, key: overlap ? renewed.key : key, query }),
    ).rejects.toMatchObject({ status: 403 })
    expect(await call('/pair/receive', { id, ticket })).toEqual({})
    const { mobile, usedPrevious } = await call('/pair/status', { id }, true)
    expect(usedPrevious).toBe(overlap)
    const approve = { id, challenge: mobile.code_challenge, jwe: 'encrypted' }
    await expect(call('/pair/approve', approve)).rejects.toMatchObject({ status: 403 })
    generation = marker(did, kid, hash('other'))
    await expect(call('/pair/approve', approve, true)).rejects.toMatchObject({ status: 409 })
    generation = marker(did, kid, proof)
    const { receipt } = await call('/pair/approve', approve, true)
    const progress = () => call('/pair/transfer', { receipt })
    expect(await progress()).toEqual({ synced: false })
    await expect(call('/pair/transfer', { receipt: random() })).rejects.toMatchObject({
      status: 410,
    })
    await expect(call('/pair/receive', { id, ticket: key })).rejects.toMatchObject({ status: 403 })
    const {
      code,
      sessionToken,
      receipt: phoneReceipt,
    } = await call('/pair/receive', { id, ticket })
    expect(phoneReceipt).toBe(receipt)
    await expect(call('/pair/receive', { id, ticket })).rejects.toMatchObject({ status: 410 })
    const grant = { client_id, code, grant_type: 'authorization_code' }
    await expect(
      call('/v1/oauth/token', { ...grant, code_verifier: random() }),
    ).rejects.toMatchObject({ status: 401 })
    const tokens = await call('/v1/oauth/token', { ...grant, code_verifier: verifier })
    expect(tokens).toMatchObject({
      keys_jwe: 'encrypted',
      session_token: sessionToken,
    })
    await db.set(keys.activity(keys.mobileRefresh('another-device')), 100)
    expect(await progress()).toEqual({ synced: false })
    await db.set(keys.activity(keys.mobileRefresh(hash(tokens.refresh_token))), 101)
    expect(await progress()).toEqual({ synced: true })
    await db.close()
  },
)
