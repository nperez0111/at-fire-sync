import { grantKey } from '../../../firefox/grants.ts'
import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/validation.ts'
import { syncScope } from '../../../firefox/identity.ts'
import { requireAccess } from '../../../firefox/auth.ts'
import { issueForDevice } from '../../../firefox/tokens.ts'

export default handler(async (ctx) => {
  const { mobile, link, token } = await requireAccess(ctx)
  check(token.scope.includes(syncScope) && ctx.req.headers['x-keyid'] === link.kid, 401)
  if (mobile) ctx.res.setHeader('X-Timestamp', String(Date.now() / 1000))
  const grant = grantKey(token.id, mobile)
  return issueForDevice(ctx, link, grant)
})
