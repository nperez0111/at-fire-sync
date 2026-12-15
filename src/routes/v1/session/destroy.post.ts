import { handler } from '../../../http/handler.ts'
import { revokeSession } from '../../../firefox/registry.ts'
import { requireSession } from '../../../firefox/auth.ts'

export default handler(async (ctx) => {
  const { id, did, grant } = await requireSession(ctx)
  await revokeSession(ctx.db, did, id, !!grant)
  return {}
})
