import { createPublicKey } from 'node:crypto'
import * as v from 'valibot'
import { check, json, parse } from '../core/validation.ts'

import { androidClient, base64url32, isNativeClient, syncScope as sync } from './identity.ts'
export { iosClient } from './identity.ts'
export const sessionScope = 'https://identity.mozilla.com/tokens/session'

const publicKey = v.object({
  kty: v.literal('EC'),
  crv: v.literal('P-256'),
  d: v.optional(v.never()),
  x: base64url32,
  y: base64url32,
})
const authorization = v.object({
  code_challenge: base64url32,
  state: v.pipe(v.string(), v.regex(/^[\w-]{16,128}$/)),
  keys_jwk: v.pipe(v.string(), v.regex(/^[\w-]{1,1024}$/)),
})

// Firefox mobile generates its own PKCE verifier and key pair before opening
// the web view. There is deliberately no HTTP redirect target for the code.
export function nativeRequest(params: URLSearchParams) {
  const field = (name: string) => {
    const values = params.getAll(name)
    check(values.length === 1 && values[0])
    return values[0]
  }
  const clientId = field('client_id')
  check(isNativeClient(clientId) && field('context') === 'oauth_webchannel_v1')
  check(!params.has('redirect_uri') && field('response_type') === 'code')
  check(field('code_challenge_method') === 'S256' && field('access_type') === 'offline')
  const { code_challenge, state, keys_jwk } = parse(authorization, {
    code_challenge: field('code_challenge'),
    state: field('state'),
    keys_jwk: field('keys_jwk'),
  })
  const scope =
    clientId === androidClient && !params.has('scope') ? `profile ${sync}` : field('scope')
  const scopes = scope.split(' ')
  check(scopes.includes(sync) && scopes.includes('profile'))
  check(scopes.length <= 3 && scopes.every((s) => [sync, sessionScope, 'profile'].includes(s)))
  const key = parse(v.pipe(json, publicKey), Buffer.from(keys_jwk, 'base64url').toString())
  try {
    createPublicKey({ key, format: 'jwk' })
  } catch {
    check(false)
  }
  return {
    clientId,
    platform: clientId === androidClient ? 'android' : 'ios',
    code_challenge,
    state,
    keys_jwk,
    scope,
  }
}

export function discovery(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: origin + '/authorization',
    token_endpoint: origin + '/v1/oauth/token',
    userinfo_endpoint: origin + '/v1/profile',
    introspection_endpoint: origin + '/v1/introspect',
    revocation_endpoint: origin + '/v1/destroy',
    jwks_uri: origin + '/v1/jwks',
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['profile', sync, sessionScope],
  }
}
