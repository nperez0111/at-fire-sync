import { createSyncStorage } from './storage.js'
import type { Storage } from './types.js'

/** Short-lived AT Fire Sync token-server response. Keep it in memory. */
export interface SyncToken {
  readonly api_endpoint: string
  readonly id: string
  readonly key: string
}

const utf8 = new TextEncoder()

function base64(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

/** Use a token from a trusted AT Fire Sync server. The server verifies all claims. */
export function createTokenStorage(
  { api_endpoint, id, key }: SyncToken,
  send: typeof fetch = globalThis.fetch,
): Storage {
  const endpoint = new URL(api_endpoint)
  if (
    endpoint.protocol !== 'https:' ||
    api_endpoint !== endpoint.origin + endpoint.pathname ||
    !/^\/1\.5\/\d{1,10}$/.test(endpoint.pathname) ||
    !/^[\w-]{1,4096}$/.test(id) ||
    !key
  )
    throw new Error('Invalid AT Fire Sync token')

  // The token ID binds the request to the account and generation, even when
  // the host app switches accounts while this client is open.
  const raw = atob(id.replaceAll('-', '+').replaceAll('_', '/'))
  const claims: unknown = JSON.parse(
    new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))),
  )
  if (!Array.isArray(claims) || typeof claims[0] !== 'string' || typeof claims[1] !== 'string')
    throw new Error('Invalid AT Fire Sync account')
  const [did, keyId] = claims
  let signingKey: Promise<CryptoKey> | undefined
  return createSyncStorage({
    did,
    keyId,
    async request(path, init) {
      const url = new URL(api_endpoint + path)
      const ts = Math.floor(Date.now() / 1000)
      const nonce = crypto.randomUUID()
      const headers = new Headers(init.headers)
      const body = init.body
      if (body != null && typeof body !== 'string') throw new Error('Expected a JSON body')
      const payload =
        body == null
          ? ''
          : base64(
              await crypto.subtle.digest(
                'SHA-256',
                utf8.encode(`hawk.1.payload\napplication/json\n${body}\n`),
              ),
            )
      const normalized = [
        'hawk.1.header',
        ts,
        nonce,
        init.method,
        url.pathname + url.search,
        url.hostname,
        url.port || 443,
        payload,
        '',
        '',
      ].join('\n')
      signingKey ??= crypto.subtle.importKey(
        'raw',
        utf8.encode(key),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      )
      const mac = base64(
        await crypto.subtle.sign('HMAC', await signingKey, utf8.encode(normalized)),
      )
      headers.set(
        'Authorization',
        `Hawk id="${id}", ts="${ts}", nonce="${nonce}", hash="${payload}", mac="${mac}"`,
      )
      return send(url.href, { ...init, headers, credentials: 'omit', redirect: 'error' })
    },
  })
}
