import { handler } from '../../../http/handler.ts'
import { requireDevice } from '../../../firefox/auth.ts'
import { listDevices } from '../../../firefox/devices.ts'

export default handler((ctx) => {
  const { did, id, grant } = requireDevice(ctx)
  return listDevices(ctx, did, id, !!grant)
})
