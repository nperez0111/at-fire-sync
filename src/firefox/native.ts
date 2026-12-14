import { createPublicKey } from 'node:crypto'
import { check } from '../core/validation.ts'

import { androidClient, isNativeClient, syncScope as sync } from './identity.ts'
export { iosClient } from './identity.ts'
export const sessionScope = 'https://identity.mozilla.com/tokens/session'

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
  const code_challenge = field('code_challenge')
  const state = field('state')
  const keys_jwk = field('keys_jwk')
  const scope =
    clientId === androidClient && !params.has('scope') ? `profile ${sync}` : field('scope')
  const scopes = scope.split(' ')
  check(scopes.includes(sync) && scopes.includes('profile'))
  check(scopes.length <= 3 && scopes.every((s) => [sync, sessionScope, 'profile'].includes(s)))
  check(/^[\w-]{43}$/.test(code_challenge) && /^[\w-]{16,128}$/.test(state))
  check(/^[\w-]{1,1024}$/.test(keys_jwk))
  const key = JSON.parse(Buffer.from(keys_jwk, 'base64url').toString())
  check(key?.kty === 'EC' && key.crv === 'P-256' && !('d' in key))
  check(/^[\w-]{43}$/.test(key.x) && /^[\w-]{43}$/.test(key.y))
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
