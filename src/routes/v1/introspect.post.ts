import { handler } from '../../http/handler.ts'
import { hash } from '../../core/shared.ts'
import { linked } from '../../firefox/mobile-grants.ts'

export default handler(async (ctx) => {
  const { token } = JSON.parse(ctx.body)
  const grant = typeof token === 'string' && ctx.db.get('ios-refresh:' + hash(token))
  return { active: !!linked(ctx.db, grant) }
})
