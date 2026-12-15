import * as v from 'valibot'
import { renewGrant, deviceLifetime, trackGrant, deviceTransaction, withGrant } from './registry.ts'
import { check, json, jsonObject, parse } from '../core/validation.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { type Store } from '../core/store.ts'
import { profile, isNativeClient } from './identity.ts'
import type { NativeCode } from './codes.ts'
import { issueAccess, linked, type NativeGrant } from './grants.ts'

const verifier = v.pipe(v.string(), v.regex(/^[\w.~-]{43,128}$/))
const refresh = v.object({
  grant_type: v.literal('refresh_token'),
  refresh_token: v.string(),
  ttl: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
})

async function exchange(db: Store, data: Record<string, unknown>) {
  const key = keys.mobileCode(hash(parse(v.string(), data.code)))
  const did = (await db.get(key))?.did
  check(did, 401)
  return deviceTransaction(db, did, async () => {
    const code: NativeCode | undefined = await db.consume(key)
    check(
      code &&
        code.did === did &&
        code.clientId === data.client_id &&
        code.sessionToken &&
        (await linked(db, code)) &&
        v.is(verifier, data.code_verifier) &&
        code.challenge === hash(data.code_verifier),
      401,
    )
    const { binding, scope, jwe, clientId, sessionToken } = code
    const refresh_token = random()
    const id = hash(refresh_token)
    const sessionId = hash(sessionKeys(sessionToken).id)
    const grant: NativeGrant = { did, binding, scope, sessionId, clientId }
    await db.set(keys.mobileSession(sessionId), id, deviceLifetime)
    await db.set(keys.mobileRefresh(id), grant, deviceLifetime)
    await trackGrant(db, did, id, true)
    await db.set(keys.uid(profile(did).uid), true)
    return {
      ...(await issueAccess(db, id, scope, true)),
      refresh_token,
      session_token: sessionToken,
      keys_jwe: jwe,
    }
  })
}

export async function mobileToken(db: Store, body: string) {
  const data = parse(v.pipe(json, jsonObject), body)
  if (!isNativeClient(data.client_id)) return
  if (data.grant_type === 'authorization_code') return exchange(db, data)
  const { refresh_token, ttl } = parse(refresh, data)
  const id = hash(refresh_token)
  return withGrant(db, keys.mobileRefresh(id), async (grant) => {
    check('sessionId' in grant && grant.clientId === data.client_id && grant.sessionId, 401)
    const scope = parse(v.optional(v.string(), grant.scope), data.scope, 403)
    const allowed = grant.scope.split(' ')
    check(
      scope.split(' ').every((s) => s && allowed.includes(s)),
      403,
    )
    const token = await issueAccess(db, id, scope, true, ttl)
    await renewGrant(db, id, grant)
    return token
  })
}
