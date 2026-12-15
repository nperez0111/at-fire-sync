import { handler } from '../../../http/handler.ts'
import { requireDevice } from '../../../firefox/auth.ts'
import { updateDevice } from '../../../firefox/devices.ts'

export default handler(async (ctx) => {
  const { did, id, grant } = await requireDevice(ctx)
  return updateDevice(ctx, did, id, !!grant)
})
