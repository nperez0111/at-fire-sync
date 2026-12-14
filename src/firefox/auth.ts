import { grantKey, linked } from './grants.ts'
import { keys } from '../core/keys.ts'
import type { Link } from './link.ts'
import { check } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { authenticateSession } from './desktop.ts'
import { bearerId, mobileRefresh, mobileSession } from './mobile.ts'

export function desktopSession(context: Context) {
  const { id, user } = authenticateSession(context)
  const data = context.body ? JSON.parse(context.body) : {}
  return { id, did: user, data, grant: undefined }
}

export function requireSession(context: Context) {
  return mobileSession(context) ?? desktopSession(context)
}

export function requireDevice(context: Context) {
  check(!mobileSession(context), 403)
  const mobile = mobileRefresh(context)
  if (mobile) return mobile
  const { id, user } = authenticateSession(context)
  return { id, did: user, grant: undefined }
}

type Access = {
  did: string
  link: Link
  token: { scope: string[]; id: string }
  mobile: boolean
}

export function requireAccess(context: Context): Access {
  const { db } = context
  check(!mobileSession(context), 403)
  const id = bearerId(context)
  check(id, 401)
  const mobileAccess = db.get(keys.mobileAccess(id))
  const mobile = !!mobileAccess
  const token = mobileAccess ?? db.get(keys.access(id))
  const grant = token && db.get(grantKey(token.id, mobile))
  const link = linked(db, grant)
  check(link, 401)
  return { did: grant.did, link, token, mobile }
}
