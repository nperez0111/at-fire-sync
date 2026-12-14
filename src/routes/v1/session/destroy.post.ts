import { handler } from '../../../http/handler.ts'
import { removeDevice } from '../../../account/registry.ts'
import { requireSession } from '../../../firefox/api.ts'
import { deviceId } from '../../../firefox/devices.ts'
import { revoke } from '../../../firefox/mobile-grants.ts'

export default handler(async (ctx) => {
  const { id, did, grant } = requireSession(ctx)
  if (grant) revoke(ctx.db, id, grant)
  else {
    removeDevice(ctx.db, did, deviceId(id))
    ctx.db.del('session:' + id)
  }
  return {}
})
