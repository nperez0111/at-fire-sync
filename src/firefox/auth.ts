import { grantKey, linked } from './grants.ts'
import { keys } from '../core/keys.ts'
import type { Link } from './link.ts'
import { check } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { authenticateSession } from './desktop.ts'
import { bearerId, mobileRefresh, mobileSession } from './mobile.ts'

export async function desktopSession(context: Context) {
  const { id, user } = await authenticateSession(context)
  const data = context.body ? JSON.parse(context.body) : {}
  return { id, did: user, data, grant: undefined }
}

export async function requireSession(context: Context) {
  return (await mobileSession(context)) ?? desktopSession(context)
}

export async function requireDevice(context: Context) {
  check(!(await mobileSession(context)), 403)
  const mobile = await mobileRefresh(context)
  if (mobile) return mobile
  const { id, user } = await authenticateSession(context)
  return { id, did: user, grant: undefined }
}

type Access = {
  did: string
  link: Link
  token: { scope: string[]; id: string }
  mobile: boolean
}

export async function requireAccess(context: Context): Promise<Access> {
  const { db } = context
  check(!(await mobileSession(context)), 403)
  const id = bearerId(context)
  check(id, 401)
  const mobileAccess = await db.get(keys.mobileAccess(id))
  const mobile = !!mobileAccess
  const token = mobileAccess ?? (await db.get(keys.access(id)))
  const grant = token && (await db.get(grantKey(token.id, mobile)))
  const link = await linked(db, grant)
  check(link, 401)
  return { did: grant.did, link, token, mobile }
}
