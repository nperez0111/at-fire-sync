import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'
import { linked, revoke } from './mobile-grants.ts'

type Grant = Parameters<typeof revoke>[2]

export function bearerId({ req }: Context) {
  const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')
  return bearer && hash(bearer[1])
}

export function mobileSession({ db, req }: Context) {
  const typed = /^Bearer fxs_([a-f0-9]{64})$/.exec(req.headers.authorization || '')
  if (!typed) return
  const sessionId = hash(typed[1])
  const id: string | undefined = db.get('ios-session:' + sessionId)
  if (!id) return
  const grant: Grant | undefined = db.get('ios-refresh:' + id)
  check(grant?.sessionId === sessionId && linked(db, grant), 401)
  return { id, grant, did: grant.did }
}

// Device requests use the refresh token itself, never a scoped access token.
export function mobileRefresh(context: Context) {
  const id = bearerId(context)
  if (!id) return
  const grant: Grant | undefined = context.db.get('ios-refresh:' + id)
  if (!grant) return
  check(linked(context.db, grant), 401)
  return { id, grant, did: grant.did }
}

// application-services discards the initial broad access token immediately.
export function destroyToken({ db, body }: Context, includeDesktop: boolean) {
  const { token, refresh_token } = JSON.parse(body)
  if (typeof refresh_token === 'string') {
    const id = hash(refresh_token)
    const grant = db.get('ios-refresh:' + id)
    if (grant) revoke(db, id, grant)
  } else if (typeof token === 'string') {
    const id = hash(token)
    const key = 'ios-access:' + id
    db.del(includeDesktop && !db.get(key) ? 'access:' + id : key)
  }
  return {}
}
