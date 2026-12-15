import { handler } from '../../../http/handler.ts'
import { desktopToken } from '../../../firefox/desktop.ts'
import { mobileToken } from '../../../firefox/mobile-grants.ts'

export default handler(async (ctx) => {
  return (await mobileToken(ctx.db, ctx.body)) ?? desktopToken(ctx)
})
