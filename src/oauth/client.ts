import { generateKeyPairSync } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { hash } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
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
  check(started > (db.get(keys.resetAt(did)) ?? -1), 403)
  check(started > (db.get(keys.deletedAt(hash(did))) ?? -1), 403)
}

export function grantStore(db: Store) {
  const store = db.adapter(keys.at.prefix)
  // The SDK reads and revokes an existing grant *before* storing a replacement,
  // then attempts deletion again if persistence fails. Fence all three operations.
  function checkCallback(did: string) {
    const flow = authorization.getStore()
    if (!flow) return false
    if ('did' in flow) check(flow.did === did && db.get(keys.browser(flow.browser)) === did, 403)
    else currentLogin(db, did, flow.started)
    return true
  }
  return {
    async get(did: string) {
      checkCallback(did)
      return store.get(did)
    },
    async set(did: string, value: unknown) {
      if (!checkCallback(did)) {
        // A refresh in flight at deletion must not recreate its missing root.
        check(!db.get(keys.deletedAt(hash(did))) || db.get(keys.at(did)), 403)
      }
      await store.set(did, value)
    },
    async del(did: string) {
      if (checkCallback(did)) {
        // A callback rotates the provider grant, not the user's browser sessions.
        forgetCheck(db, did)
        return store.del(did)
      }
      // When OAuth refresh detects a revoked grant, end every web session
      // for that DID. A later sign-in must not revive an old cookie.
      for (const key of db.keys(keys.browser.prefix, keys.browser.end)) {
        if (db.get(key) === did) {
          db.del(key)
          db.del(keys.unlock(key.slice(keys.browser.prefix.length)))
          db.del(keys.setupDraft(key.slice(keys.browser.prefix.length)))
        }
      }
      forgetCheck(db, did)
      await store.del(did)
    },
  }
}

function signingKey(db: Store) {
  db.transaction(() => {
    if (db.get(keys.oauthSigningKey)) return
    if (db.hasRecords()) throw new Error('Existing database is missing its OAuth signing key')
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const jwk = {
      ...privateKey.export({ format: 'jwk' }),
      kid: 'sync-1',
      key_ops: ['sign'],
      alg: 'ES256',
    }
    db.set(keys.oauthSigningKey, jwk, 'permanent')
  })
  return JoseKey.fromJWK(db.get(keys.oauthSigningKey))
}

export async function oauthClient(db: Store, origin: string, scope: string) {
  const key = await signingKey(db)
  return new NodeOAuthClient({
    fetch: secureFetch,
    requestLock: locked,
    keyset: [key],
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
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: 'ES256',
      jwks_uri: origin + '/jwks.json',
    },
    stateStore: db.adapter(keys.state.prefix, 600),
    sessionStore: grantStore(db),
  })
}
