import { finishLogin } from '../firefox/login.ts'
import { sessionKey } from '../account/session-key.ts'
import { handler } from '../http/handler.ts'

import { hash, sessionKeys } from '../core/shared.ts'

export default handler(async (ctx) => {
  const result = await finishLogin(ctx, ctx.getRemote)
  const session = hash(sessionKeys(result.sessionToken).id)
  ctx.db.set('onboarding:' + ctx.browser, { did: ctx.did, session }, 600)
  return { ...result, wrappingKey: sessionKey(ctx, true) }
})
