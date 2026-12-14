import { handler } from '../../../http/handler.ts'
import { requireDevice } from '../../../firefox/api.ts'
import { updateDesktopDevice, updateMobileDevice } from '../../../firefox/devices.ts'

export default handler(async (ctx) => {
  const session = requireDevice(ctx)
  const { did, id } = session
  return session.grant
    ? updateMobileDevice(ctx, did, id)
    : updateDesktopDevice(ctx, did, id, session.data)
})
