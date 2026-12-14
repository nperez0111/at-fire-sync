import { handler } from '../../../../http/handler.ts'
import { requireDevice } from '../../../../firefox/api.ts'

export default handler(async (ctx) => {
  requireDevice(ctx)
  return { index: 0, messages: [], last: true }
})
