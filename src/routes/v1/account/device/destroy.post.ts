import { handler } from '../../../../http/handler.ts'
import { check } from '../../../../core/validation.ts'
import { requireDevice } from '../../../../firefox/auth.ts'
import { deviceId } from '../../../../firefox/grants.ts'
import { revokeSession } from '../../../../firefox/registry.ts'

export default handler(async (ctx) => {
  const { id, grant } = await requireDevice(ctx)
  check(grant, 404)
  check(JSON.parse(ctx.body)?.id === deviceId(id), 403)
  await revokeSession(ctx.db, grant.did, id, true)
  return {}
})
