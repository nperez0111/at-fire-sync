import { sessionKey } from '../account/session-key.ts'
import { checkPage } from '../account/page-binding.ts'
import { handler } from '../http/handler.ts'

export default handler(async (ctx) => {
  await checkPage(ctx)
  return { wrappingKey: await sessionKey(ctx) }
})
