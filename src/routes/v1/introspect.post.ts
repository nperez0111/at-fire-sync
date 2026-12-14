import { handler } from '../../http/handler.ts'
import { hash } from '../../core/crypto.ts'
import { linked, nativeKey } from '../../firefox/grants.ts'

export default handler(async (ctx) => {
  const { token } = JSON.parse(ctx.body)
  const grant = typeof token === 'string' && ctx.db.get(nativeKey(hash(token)))
  return { active: !!linked(ctx.db, grant) }
})
