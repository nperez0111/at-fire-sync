import { handler } from '../../../http/handler.ts'
import { requireSession } from '../../../firefox/auth.ts'
import { attachedClients } from '../../../firefox/devices.ts'

export default handler(async (ctx) => {
  const { id, did, grant } = requireSession(ctx)
  ctx.res.setHeader('X-Timestamp', String(Date.now()))
  return attachedClients(ctx, did, id, grant ? 'ios' : 'desktop', grant?.clientId)
})
