import { check } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { authenticateSession } from './desktop.ts'
import { mobileRefresh, mobileSession } from './mobile.ts'

export function desktopSession(context: Context) {
  const { id, user } = authenticateSession(context)
  const data = context.body ? JSON.parse(context.body) : {}
  return { id, did: user as string, data, grant: undefined }
}

export function requireSession(context: Context) {
  return mobileSession(context) ?? desktopSession(context)
}

export function requireDevice(context: Context) {
  check(!mobileSession(context), 403)
  const mobile = mobileRefresh(context)
  if (mobile) return mobile
  const { id, user } = authenticateSession(context)
  return { id, did: user as string, grant: undefined }
}
