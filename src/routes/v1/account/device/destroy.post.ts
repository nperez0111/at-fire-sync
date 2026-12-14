import { handler } from '../../../../http/handler.ts'
import { check } from '../../../../core/validation.ts'
import { requireDevice } from '../../../../firefox/api.ts'
import { deviceId } from '../../../../firefox/devices.ts'
import { revoke } from '../../../../firefox/mobile-grants.ts'

export default handler(async (ctx) => {
  const { id, grant } = requireDevice(ctx)
  check(grant, 404)
  check(JSON.parse(ctx.body)?.id === deviceId(id), 403)
  revoke(ctx.db, id, grant)
  return {}
})
