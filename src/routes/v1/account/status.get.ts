import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/validation.ts'
import { mobileRefresh, mobileSession } from '../../../firefox/mobile.ts'

export default handler(async (ctx) => {
  check(!mobileSession(ctx), 403)
  mobileRefresh(ctx)
  return { exists: !!ctx.db.get('uid:' + ctx.url.searchParams.get('uid')) }
})
