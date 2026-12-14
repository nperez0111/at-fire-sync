import { linked, desktopKey, nativeKey } from './grants.ts'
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
  const token = db.get('ios-access:' + id)
  if (token) {
    const grant = db.get(nativeKey(token.id))
    const link = linked(db, grant)
    check(link, 401)
    return { did: grant.did, link, token, mobile: true }
  }
  const access = db.get('access:' + id)
  const session = access && db.get(desktopKey(access.id))
  const link = linked(db, session)
  check(link, 401)
  return { did: session.did, link, token: access, mobile: false }
}
