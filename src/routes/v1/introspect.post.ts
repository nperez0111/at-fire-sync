import { handler } from '../../http/handler.ts'
import { hash } from '../../core/crypto.ts'
import { linked } from '../../firefox/grants.ts'
import { keys } from '../../core/keys.ts'

export default handler(async (ctx) => {
  const { token } = JSON.parse(ctx.body)
  const grant = typeof token === 'string' && (await ctx.db.get(keys.mobileRefresh(hash(token))))
  return { active: !!(await linked(ctx.db, grant)) }
})
