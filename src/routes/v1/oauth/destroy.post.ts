import { handler } from '../../../http/handler.ts'
import { destroyToken } from '../../../firefox/mobile.ts'

export default handler(async (ctx) => {
  return destroyToken(ctx, true)
})
