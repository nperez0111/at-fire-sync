import { compactDecrypt, exportJWK, generateKeyPair } from 'jose'
import { expect, test, vi } from 'vitest'
import { browserCookie, pageHeaders, result, testApp } from './app.ts'
import { iosClient, nativeRequest } from '../src/firefox/native.ts'
import { hash, random } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { Store } from '../src/core/store.ts'
import { androidClient } from '../src/firefox/identity.ts'

for (const client_id of [iosClient, androidClient])
  test(
    client_id +
      ' WebChannel hands the native caller a code and only its private key opens the Sync key',
    async () => {
      const { publicKey, privateKey } = await generateKeyPair('ECDH-ES')
      const verifier = random(),
        state = random(),
        browser = random()
      const sync = 'https://identity.mozilla.com/apps/oldsync'
      const params = new URLSearchParams({
        client_id,
        context: 'oauth_webchannel_v1',
        response_type: 'code',
        state,
        code_challenge_method: 'S256',
        code_challenge: hash(verifier),
        access_type: 'offline',
        keys_jwk: Buffer.from(JSON.stringify(await exportJWK(publicKey))).toString('base64url'),
        scope: `profile ${sync}`,
      })
      const db = new Store(':memory:')
      db.set(keys.mobileBrowser(hash(browser)), nativeRequest(params))
      params.set('redirect_uri', 'https://other.invalid/')
      expect(() => nativeRequest(params)).toThrow()
      const origin = 'https://accounts.example',
        did = 'did:plc:test'
      let created = false
      const cookie = browserCookie(db, did, browser)
      const app = testApp(db, origin, {
        getRemote: async () => async (op, data) => {
          if (op === 'createSpace') {
            created = true
            return {}
          }
          if (op === 'applyWrites') {
            expect(data.writes).toMatchObject([{ rkey: 'generation' }])
            return {}
          }
          expect(op).toBe('getSpace')
          return created
            ? { space: data.space, policy: { $type: 'com.atproto.personalspace.policy' } }
            : null
        },
      })
      const post = async (path: string, body: string) =>
        result(
          await app.request(path, {
            method: 'POST',
            body,
            headers: pageHeaders(origin, did, cookie),
          }),
        )
      const fields: Record<string, any> = {}
      const querySelector = (id: string) =>
        (fields[id] ??= { value: '', addEventListener() {}, removeAttribute() {}, dataset: {} })
      fields['#unlock-passkey'] = false
      const bridge = new EventTarget()
      let code = ''
      let session = ''
      const commands: string[] = []
      bridge.addEventListener('WebChannelMessageToChrome', (event) => {
        const detail = (event as CustomEvent).detail
        const { id, message } = client_id === androidClient ? JSON.parse(detail) : detail
        if (client_id === androidClient && message.command === 'fxaccounts:oauth_login')
          expect(message.data.action).toBe('signin')
        commands.push(message.command)
        if (message.command === 'fxaccounts:can_link_account') {
          bridge.dispatchEvent(
            new CustomEvent('WebChannelMessageToContent', {
              detail: JSON.stringify({
                id,
                message: { messageId: Number(message.messageId), data: { ok: true } },
              }),
            }),
          )
        } else if (message.command === 'fxaccounts:login') session = message.data.sessionToken
        else if (message.data.state === state) code = message.data.code
      })
      vi.stubGlobal('document', { querySelector })
      vi.stubGlobal('fetch', async (path: string, options: { body: string }) =>
        Response.json(await post(path, options.body)),
      )
      for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent'] as const)
        vi.stubGlobal(name, bridge[name].bind(bridge))
      try {
        vi.resetModules()
        // @ts-expect-error Browser entrypoint is plain JS.
        await import('../src/client/signin.js')
        const key = fields['#recovery'].value.slice(14)
        expect(key).toHaveLength(86)
        fields['#key-saved'].checked = true
        await fields['#key-form'].onsubmit({ preventDefault() {} })
        expect(created).toBe(true)
        expect(db.get(keys.link(did)).origin).toBe(origin)
        expect(commands).toEqual([
          'fxaccounts:can_link_account',
          'fxaccounts:login',
          'fxaccounts:oauth_login',
        ])
        expect(session).toMatch(/^[a-f0-9]{64}$/)
        await expect(
          post(
            '/v1/oauth/token',
            JSON.stringify({
              client_id: client_id === iosClient ? androidClient : iosClient,
              grant_type: 'authorization_code',
              code,
              code_verifier: verifier,
            }),
          ),
        ).rejects.toMatchObject({ status: 401 })
        const result = (await post(
          '/v1/oauth/token',
          JSON.stringify({
            client_id,
            grant_type: 'authorization_code',
            code,
            code_verifier: verifier,
          }),
        )) as { keys_jwe: string; session_token: string }
        expect(result.session_token).toBe(session)
        const { plaintext } = await compactDecrypt(result.keys_jwe, privateKey)
        expect(JSON.parse(new TextDecoder().decode(plaintext))[sync].k).toBe(key)
      } finally {
        vi.unstubAllGlobals()
        db.db.close()
      }
    },
  )
