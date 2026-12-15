import { accountTransaction } from '../account/transaction.ts'
import { revokeBrowsers } from '../account/revoke.ts'
import { generateKeyPairSync } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { hash } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { check } from '../core/validation.ts'
import { JoseKey } from '@atproto/jwk-jose'
import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { secureFetch } from '../core/transport.ts'
import { type Store } from '../core/store.ts'
import { forgetCheck } from './checks.ts'

// The SDK persists tokens before returning the authenticated DID to our callback.
// Check the flow there too, so an outstanding login cannot restore a deleted grant.
export type LoginFlow = { started: number; issued?: string }
export const authorization = new AsyncLocalStorage<LoginFlow | { did: string; browser: string }>()

export async function currentLogin(db: Store, did: string, started: number) {
  check(started > ((await db.get(keys.resetAt(did))) ?? -1), 403)
  check(started > ((await db.get(keys.deletedAt(hash(did)))) ?? -1), 403)
}

export function grantStore(db: Store) {
  const store = db.adapter(keys.at.prefix)
  // The SDK reads and revokes an existing grant *before* storing a replacement,
  // then attempts deletion again if persistence fails. Fence all three operations.
  async function checkCallback(did: string) {
    const flow = authorization.getStore()
    if (!flow) return false
    if ('did' in flow)
      check(flow.did === did && (await db.get(keys.browser(flow.browser))) === did, 403)
    else await currentLogin(db, did, flow.started)
    return true
  }
  return {
    async get(did: string) {
      if (!authorization.getStore()) return store.get(did)
      return accountTransaction(db, did, async () => {
        await checkCallback(did)
        return store.get(did)
      })
    },
    async set(did: string, value: unknown) {
      const save = () =>
        accountTransaction(db, did, async () => {
          // A refresh in flight at deletion must not recreate its missing root.
          if (!(await checkCallback(did))) check(await store.get(did), 403)
          await store.set(did, value)
        })
      // SessionGetter holds this requestLock throughout refresh, but callback
      // writes are outside it. Serialize replacement with those refreshes too.
      const flow = authorization.getStore()
      if (!flow) return save()
      await db.locked(`@atproto-oauth-client-${did}`, save)
      if ('started' in flow) flow.issued = did
    },
    async del(did: string) {
      // A callback replaces the root in one write. Neither the SDK's preliminary
      // revoke nor its failure cleanup may delete a concurrent replacement.
      if (await checkCallback(did)) return
      // When OAuth refresh detects a revoked grant, end every web session
      // for that DID. A later sign-in must not revive an old cookie.
      await accountTransaction(db, did, async () => {
        await revokeBrowsers(db, did)
        await store.del(did)
      })
      forgetCheck(db, did)
    },
  }
}

async function signingKey(db: Store) {
  await db.locked(keys.oauthSigningKey, () =>
    db.transaction(async () => {
      if (await db.get(keys.oauthSigningKey)) return
      if (await db.hasRecords())
        throw new Error('Existing database is missing its OAuth signing key')
      const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
      const jwk = {
        ...privateKey.export({ format: 'jwk' }),
        kid: 'sync-1',
        key_ops: ['sign'],
        alg: 'ES256',
      }
      await db.set(keys.oauthSigningKey, jwk, 'permanent')
    }),
  )
  return JoseKey.fromJWK(await db.get(keys.oauthSigningKey))
}

export async function oauthClient(db: Store, origin: string, scope: string) {
  const key = await signingKey(db)
  return new NodeOAuthClient({
    fetch: secureFetch,
    requestLock: (key, fn) => db.locked(key, fn),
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
    stateStore: {
      ...db.adapter(keys.state.prefix, 600),
      // The SDK calls get then del. Consume on read to prevent parallel replay.
      get: (state) => db.consume(keys.state(state)),
    },
    sessionStore: grantStore(db),
  })
}
