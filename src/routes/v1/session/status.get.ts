import { handler } from '../../../http/handler.ts'
import { requireSession } from '../../../firefox/auth.ts'
import { profile } from '../../../firefox/identity.ts'

export default handler(async (ctx) => {
  return profile((await requireSession(ctx)).did)
})
