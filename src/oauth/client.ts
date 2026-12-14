import { readFileSync } from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { hash } from '../core/crypto.ts'
import { check } from '../core/validation.ts'
import { JoseKey } from '@atproto/jwk-jose'
import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { secureFetch } from '../core/transport.ts'
import { locked } from '../core/lock.ts'
import { type Store } from '../core/store.ts'
import { forgetCheck } from './checks.ts'

// The SDK persists tokens before returning the authenticated DID to our callback.
// Check the flow there too, so an outstanding login cannot restore a deleted grant.
export const authorization = new AsyncLocalStorage<
  { started: number } | { did: string; browser: string }
>()

export function currentLogin(db: Store, did: string, started: number) {
  check(started > (db.get('reset-at:' + did) ?? -1), 403)
  check(started > (db.get('deleted-at:' + hash(did)) ?? -1), 403)
}

export function grantStore(db: Store) {
  const store = db.adapter('at:')
  return {
    get: store.get,
    async set(did: string, value: unknown) {
      const flow = authorization.getStore()
      if (flow) {
        if ('did' in flow) {
          check(flow.did === did && db.get('browser:' + flow.browser) === did, 403)
        } else currentLogin(db, did, flow.started)
      } else {
        // A refresh in flight at deletion must not recreate its missing root.
        check(!db.get('deleted-at:' + hash(did)) || db.get('at:' + did), 403)
      }
      await store.set(did, value)
    },
    async del(did: string) {
      // When OAuth refresh detects a revoked grant, end every web session
      // for that DID. A later sign-in must not revive an old cookie.
      for (const key of db.keys('browser:', 'browser;')) {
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
