import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'
import { bearerId, mobileSession } from './mobile.ts'
import { linked } from './mobile-grants.ts'
import type { Link } from './link.ts'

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
    const grant = db.get('ios-refresh:' + token.id)
    const link = linked(db, grant)
    check(link, 401)
    return { did: grant.did, link, token, mobile: true }
  }
  const access = db.get('access:' + id)
  const session = access && db.get('session:' + access.id)
  const link = session && db.get('link:' + session.did)
  check(link && session.binding === hash(link.secret), 401)
  return { did: session.did, link, token: access, mobile: false }
}
