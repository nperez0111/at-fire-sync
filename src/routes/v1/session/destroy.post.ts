import { handler } from '../../../http/handler.ts'
import { revokeDeviceInTransaction, revokeMobileSession } from '../../../firefox/registry.ts'
import { mobileSession } from '../../../firefox/mobile.ts'
import { withDesktop } from '../../../firefox/desktop.ts'
import { deviceId } from '../../../firefox/grants.ts'
import { keys } from '../../../core/keys.ts'

export default handler(async (ctx) => {
  const mobile = await mobileSession(ctx)
  if (mobile) await revokeMobileSession(ctx.db, mobile.did, mobile.id)
  else
    await withDesktop(ctx, async (id, session) => {
      if (ctx.body) JSON.parse(ctx.body)
      await revokeDeviceInTransaction(ctx.db, session.did, deviceId(id), {
        root: keys.session(id),
        session,
      })
    })
  return {}
})
