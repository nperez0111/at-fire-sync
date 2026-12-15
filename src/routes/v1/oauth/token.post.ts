import { handler } from '../../../http/handler.ts'
import { desktopSession } from '../../../firefox/auth.ts'
import { desktopToken } from '../../../firefox/desktop.ts'
import { mobileToken } from '../../../firefox/mobile-grants.ts'

export default handler(async (ctx) => {
  const token = await mobileToken(ctx.db, ctx.body)
  if (token) return token
  const { id, data } = await desktopSession(ctx)
  return desktopToken(ctx.db, id, data)
})
