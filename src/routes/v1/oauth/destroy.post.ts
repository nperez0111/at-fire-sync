import { handler } from '../../../http/handler.ts'
import { destroyToken } from '../../../firefox/mobile.ts'

export default handler((ctx) => {
  return destroyToken(ctx, true)
})
