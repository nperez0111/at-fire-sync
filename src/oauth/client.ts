import { readFileSync } from 'node:fs'
import { JoseKey } from '@atproto/jwk-jose'
import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { secureFetch } from '../core/transport.ts'
import { locked } from '../core/lock.ts'
import { type Store } from '../core/store.ts'
import { forgetCheck } from './checks.ts'

export function grantStore(db: Store) {
  const store = db.adapter('at:')
  return {
    ...store,
    async del(did: string) {
      // When OAuth refresh detects a revoked grant, end every web session
      // for that DID. A later sign-in must not revive an old cookie.
      for (const { k } of db.db.prepare("SELECT k FROM kv WHERE k GLOB 'browser:*'").all()) {
        const key = String(k)
        if (db.get(key) === did) {
          db.del(key)
          db.del('unlock:' + key.slice(8))
        }
      }
      forgetCheck(db, did)
      await store.del(did)
    },
  }
}

export async function oauthClient(db: Store, origin: string, scope: string, keyFile?: string) {
  const key = keyFile ? await JoseKey.fromJWK(readFileSync(keyFile, 'utf8')) : undefined
  const auth = key
    ? ({
        token_endpoint_auth_method: 'private_key_jwt',
        token_endpoint_auth_signing_alg: 'ES256',
        jwks_uri: origin + '/jwks.json',
      } as const)
    : ({ token_endpoint_auth_method: 'none' } as const)
  return new NodeOAuthClient({
    fetch: secureFetch,
    requestLock: locked,
    keyset: key ? [key] : undefined,
    clientMetadata: {
      client_id: origin + '/client-metadata.json',
      client_uri: origin,
      client_name: 'AT Fire Sync',
      redirect_uris: [origin + '/callback'],
      scope,
      application_type: 'web',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      dpop_bound_access_tokens: true,
      ...auth,
    },
    stateStore: db.adapter('state:', 600),
    sessionStore: grantStore(db),
  })
}
