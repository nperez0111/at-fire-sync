import { sessionKey } from '../account/session-key.ts'
import { checkPage } from '../account/page-binding.ts'
import { handler } from '../http/handler.ts'

export default handler((ctx) => {
  checkPage(ctx)
  return { wrappingKey: sessionKey(ctx) }
})
