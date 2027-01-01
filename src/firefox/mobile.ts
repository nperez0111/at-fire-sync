import { checkAuth } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'
import { keys } from '../core/keys.ts'
import { linked, type NativeGrant } from './grants.ts'
import { revokeMobileSession } from './registry.ts'

export const rawBearer = /^Bearer ([a-f0-9]{64})$/

export function bearerId({ req }: Context) {
  const bearer = rawBearer.exec(req.headers.authorization || '')
  return bearer && hash(bearer[1])
}

export async function mobileSession({ db, req }: Context) {
  const typed = /^Bearer fxs_([a-f0-9]{64})$/.exec(req.headers.authorization || '')
  if (!typed) return
  const sessionId = hash(typed[1])
  const id: string | undefined = await db.get(keys.mobileSession(sessionId))
  if (!id) return
  const grant: NativeGrant | undefined = await db.get(keys.mobileRefresh(id))
  checkAuth(grant?.sessionId === sessionId && (await linked(db, grant)), 'grant_validation')
  return { id, grant, did: grant.did }
}

// Device requests use the refresh token itself, never a scoped access token.
export async function mobileRefresh(context: Context) {
  const id = bearerId(context)
  if (!id) return
  const grant: NativeGrant | undefined = await context.db.get(keys.mobileRefresh(id))
  if (!grant) return
  checkAuth(await linked(context.db, grant), 'grant_validation')
  return { id, grant, did: grant.did }
}

// application-services discards the initial broad access token immediately.
export async function destroyToken({ db, body }: Context, includeDesktop: boolean) {
  const { token, refresh_token } = JSON.parse(body)
  if (typeof refresh_token === 'string') {
    const id = hash(refresh_token)
    const grant = await db.get(keys.mobileRefresh(id))
    if (grant) await revokeMobileSession(db, grant.did, id)
  } else if (typeof token === 'string') {
    const id = hash(token)
    const key = keys.mobileAccess(id)
    await db.del(includeDesktop && !(await db.get(key)) ? keys.access(id) : key)
  }
  return {}
}
