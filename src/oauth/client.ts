import { readFileSync } from 'node:fs'
import { JoseKey } from '@atproto/jwk-jose'
import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { secureFetch } from '../core/transport.ts'
import { locked, type Store } from '../core/shared.ts'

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
    sessionStore: db.adapter('at:'),
  })
}
