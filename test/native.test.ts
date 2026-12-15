import { compactDecrypt, exportJWK, generateKeyPair } from 'jose'
import { expect, test, vi } from 'vitest'
import { browserCookie, pageHeaders, result, testApp } from './app.ts'
import { iosClient, nativeRequest } from '../src/firefox/native.ts'
import { hash, random } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { Store } from '../src/core/store.ts'
import { androidClient } from '../src/firefox/identity.ts'

test('desktop profile prompt shows the handle, waits for a decision and offers help on retry', async () => {
  const fields: Record<string, any> = {}
  const querySelector = (id: string) =>
    (fields[id] ??= { value: '', dataset: {}, addEventListener() {}, removeAttribute() {} })
  fields['#unlock-passkey'] = false
  const bridge = new EventTarget()
  const requests: any[] = []
  bridge.addEventListener('WebChannelMessageToChrome', (event) => {
    requests.push(JSON.parse((event as CustomEvent).detail))
  })
  vi.stubGlobal('document', { querySelector })
  vi.stubGlobal('fetch', async () =>
    Response.json({ uid: 'stable', email: 'stable@at.invalid', promptHandle: '@alice.example' }),
  )
  for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent'] as const)
    vi.stubGlobal(name, bridge[name].bind(bridge))
  try {
    vi.resetModules()
    // @ts-expect-error Browser entrypoint is plain JS.
    await import('../src/client/signin.js')
    await vi.waitFor(() => expect(fields['#key-form'].onsubmit).toBeTypeOf('function'))
    fields['#key-saved'].checked = true
    vi.useFakeTimers()
    const submit = async () => {
      const sent = new Promise<void>((resolve) =>
        bridge.addEventListener('WebChannelMessageToChrome', () => resolve(), { once: true }),
      )
      const done = fields['#key-form'].onsubmit({ preventDefault() {} })
      await sent
      return { done }
    }
    const first = await submit()
    const { id, message } = requests[0]
    expect(message.data).toMatchObject({ uid: 'stable', email: '@alice.example' })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fields['#key-submit'].disabled).toBe(true)
    bridge.dispatchEvent(
      new CustomEvent('WebChannelMessageToContent', {
        detail: { id, message: { messageId: message.messageId, data: { ok: false } } },
      }),
    )
    await first.done
    expect(fields['.af-setup output'].textContent).toContain('didn’t link')
    const retry = await submit()
    await vi.advanceTimersByTimeAsync(90000)
    await retry.done
    expect(fields['.af-setup output'].textContent).toContain('profile dialog')
    expect(fields['#profile-help'].hidden).toBe(false)
    expect(requests.map(({ message }) => message.command)).toEqual(
      Array(2).fill('fxaccounts:can_link_account'),
    )
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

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
      await db.set(keys.mobileBrowser(hash(browser)), nativeRequest(params))
      params.set('redirect_uri', 'https://other.invalid/')
      expect(() => nativeRequest(params)).toThrow()
      const origin = 'https://accounts.example',
        did = 'did:plc:test'
      let created = false
      const cookie = await browserCookie(db, did, browser)
      const app = testApp(db, origin, {
        getRemote: async () => async (op, data) => {
          if (op === 'createSpace') {
            created = true
            return {}
          }
          if (op === 'applyWrites') {
            expect(data.writes).toHaveLength(4)
            expect(data.writes).toContainEqual(expect.objectContaining({ rkey: 'generation' }))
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
        await vi.waitFor(() => expect(fields['#key-form'].onsubmit).toBeTypeOf('function'))
        const key = fields['#recovery'].value.slice(14)
        expect(key).toHaveLength(86)
        fields['#key-saved'].checked = true
        await fields['#key-form'].onsubmit({ preventDefault() {} })
        expect(created).toBe(true)
        expect((await db.get(keys.link(did))).origin).toBe(origin)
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
        await db.close()
      }
    },
  )
