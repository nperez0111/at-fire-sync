import { handler } from '../../http/handler.ts'
import { hash } from '../../core/crypto.ts'
import { linked } from '../../firefox/grants.ts'
import { keys } from '../../core/keys.ts'

export default handler((ctx) => {
  const { token } = JSON.parse(ctx.body)
  const grant = typeof token === 'string' && ctx.db.get(keys.mobileRefresh(hash(token)))
  return { active: !!linked(ctx.db, grant) }
})
