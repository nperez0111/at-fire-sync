import { deviceLifetime, removeDevice, trackGrant } from '../account/registry.ts'
import { check } from '../core/validation.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { type Store } from '../core/store.ts'
import { profile, iosClient, isNativeClient } from './identity.ts'
import { sessionScope } from './native.ts'
import { deviceId } from './devices.ts'

type Grant = { clientId?: string; did: string; binding: string; scope: string; sessionId?: string }
export const lifetime = deviceLifetime

export function linked(db: Store, grant?: Grant) {
  const link = grant && db.get('link:' + grant.did)
  return link && grant && hash(link.secret) === grant.binding ? link : undefined
}

function access(db: Store, id: string, scope: string, ttl = 3600) {
  check(Number.isSafeInteger(ttl) && ttl > 0)
  const expires_in = Math.min(ttl, 3600)
  const access_token = random()
  db.set('ios-access:' + hash(access_token), { id, scope: scope.split(' ') }, expires_in)
  return { access_token, token_type: 'bearer', expires_in, scope }
}

export function revoke(db: Store, id: string, grant: Grant) {
  db.del('ios-refresh:' + id)
  if (grant.sessionId) db.del('ios-session:' + grant.sessionId)
  removeDevice(db, grant.did, deviceId(id))
}

function exchange(db: Store, data: Record<string, unknown>) {
  check(typeof data.code === 'string')
  const key = 'ios-code:' + hash(data.code)
  const code = db.get(key)
  check(
    linked(db, code) &&
      (code.clientId ?? iosClient) === data.client_id &&
      typeof data.code_verifier === 'string' &&
      /^[\w.~-]{43,128}$/.test(data.code_verifier) &&
      code.challenge === hash(data.code_verifier),
    401,
  )
  db.del(key)
  const { did, binding, scope, jwe } = code
  const refresh_token = random()
  const id = hash(refresh_token)
  // application-services invalidates persisted accounts without a session
  // token, even after successful Sync. Keep it separate from desktop grants.
  const session_token =
    code.sessionToken ?? (scope.split(' ').includes(sessionScope) ? random() : undefined)
  const sessionId = session_token && hash(sessionKeys(session_token).id)
  if (sessionId) db.set('ios-session:' + sessionId, id, lifetime)
  db.set(
    'ios-refresh:' + id,
    { did, binding, scope, sessionId, clientId: data.client_id },
    lifetime,
  )
  trackGrant(db, did, 'ios-refresh:' + id)
  db.set('uid:' + profile(did).uid, true)
  return { ...access(db, id, scope), refresh_token, session_token, keys_jwe: jwe }
}

export function mobileToken(db: Store, body: string) {
  const data = JSON.parse(body)
  if (!isNativeClient(data?.client_id)) return
  if (data.grant_type === 'authorization_code') return exchange(db, data)
  check(data.grant_type === 'refresh_token' && typeof data.refresh_token === 'string')
  const id = hash(data.refresh_token)
  const grant: Grant | undefined = db.get('ios-refresh:' + id)
  check(grant && (grant.clientId ?? iosClient) === data.client_id && linked(db, grant), 401)
  const scope = data.scope === undefined ? grant.scope : data.scope
  const allowed = grant.scope.split(' ')
  check(typeof scope === 'string' && scope.split(' ').every((s) => s && allowed.includes(s)), 403)
  const token = access(db, id, scope, data.ttl)
  db.renew('ios-refresh:' + id, lifetime)
  if (grant.sessionId) db.renew('ios-session:' + grant.sessionId, lifetime)
  db.renew('device-grant:' + grant.did + ':' + deviceId(id), lifetime)
  return token
}
