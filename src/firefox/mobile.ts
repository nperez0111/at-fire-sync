import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'
import { keys } from '../core/keys.ts'
import { linked, type NativeGrant } from './grants.ts'
import { revokeSession } from './registry.ts'

export function bearerId({ req }: Context) {
  const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')
  return bearer && hash(bearer[1])
}

export function mobileSession({ db, req }: Context) {
  const typed = /^Bearer fxs_([a-f0-9]{64})$/.exec(req.headers.authorization || '')
  if (!typed) return
  const sessionId = hash(typed[1])
  const id: string | undefined = db.get(keys.mobileSession(sessionId))
  if (!id) return
  const grant: NativeGrant | undefined = db.get(keys.mobileRefresh(id))
  check(grant?.sessionId === sessionId && linked(db, grant), 401)
  return { id, grant, did: grant.did }
}

// Device requests use the refresh token itself, never a scoped access token.
export function mobileRefresh(context: Context) {
  const id = bearerId(context)
  if (!id) return
  const grant: NativeGrant | undefined = context.db.get(keys.mobileRefresh(id))
  if (!grant) return
  check(linked(context.db, grant), 401)
  return { id, grant, did: grant.did }
}

// application-services discards the initial broad access token immediately.
export async function destroyToken({ db, body }: Context, includeDesktop: boolean) {
  const { token, refresh_token } = JSON.parse(body)
  if (typeof refresh_token === 'string') {
    const id = hash(refresh_token)
    const grant = db.get(keys.mobileRefresh(id))
    if (grant) await revokeSession(db, grant.did, id, true)
  } else if (typeof token === 'string') {
    const id = hash(token)
    const key = keys.mobileAccess(id)
    db.del(includeDesktop && !db.get(key) ? keys.access(id) : key)
  }
  return {}
}
