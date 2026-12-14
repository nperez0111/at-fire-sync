import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/shared.ts'
import { requireSession } from '../../../firefox/api.ts'
import { profile } from '../../../firefox/identity.ts'

export default handler(async (ctx) => {
  const { did, grant } = requireSession(ctx)
  check(!grant, 403)
  return profile(did)
})
