import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/validation.ts'
import { keys } from '../../../core/keys.ts'
import { mobileRefresh, mobileSession } from '../../../firefox/mobile.ts'

export default handler(async (ctx) => {
  check(!(await mobileSession(ctx)), 403)
  await mobileRefresh(ctx)
  const uid = ctx.url.searchParams.get('uid')
  return { exists: !!uid && !!(await ctx.db.get(keys.uid(uid))) }
})
