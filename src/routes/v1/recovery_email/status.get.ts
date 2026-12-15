import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/validation.ts'
import { requireSession } from '../../../firefox/auth.ts'
import { profile } from '../../../firefox/identity.ts'

export default handler(async (ctx) => {
  const { did, grant } = await requireSession(ctx)
  check(!grant, 403)
  return profile(did)
})
