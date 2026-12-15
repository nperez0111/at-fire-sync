import { grantKey, linked, type DesktopGrant, type NativeGrant } from './grants.ts'
import { keys } from '../core/keys.ts'
import type { Link } from './link.ts'
import { check } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { withDesktop } from './desktop.ts'
import { withGrant } from './registry.ts'
import { bearerId, mobileRefresh, mobileSession } from './mobile.ts'

const desktopSession = async (id: string, { did }: DesktopGrant) => ({ id, did, grant: undefined })

export async function requireSession(context: Context) {
  return (await mobileSession(context)) ?? withDesktop(context, desktopSession)
}

export async function requireDevice(context: Context) {
  check(!(await mobileSession(context)), 403)
  return (await mobileRefresh(context)) ?? withDesktop(context, desktopSession)
}

export async function withDevice<T>(
  context: Context,
  run: (id: string, grant: DesktopGrant | NativeGrant) => Promise<T>,
) {
  check(!(await mobileSession(context)), 403)
  const id = bearerId(context)
  if (!id) return withDesktop(context, run)
  return withGrant(context.db, keys.mobileRefresh(id), (grant) => run(id, grant))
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
