import { handler } from '../../../http/handler.ts'
import { revokeSession } from '../../../firefox/registry.ts'
import { requireSession } from '../../../firefox/auth.ts'

export default handler((ctx) => {
  const { id, did, grant } = requireSession(ctx)
  revokeSession(ctx.db, did, id, !!grant)
  return {}
})
