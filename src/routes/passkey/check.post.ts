import { checkPage } from '../../account/page-binding.ts'
import { check } from '../../core/validation.ts'
import { keys } from '../../core/keys.ts'
import { handler } from '../../http/handler.ts'

// The passkey prompt can outlive the session that loaded the encrypted backup.
export default handler((ctx) => {
  const { did } = checkPage(ctx)
  check(
    ctx.db.get(keys.link(did))?.origin === ctx.origin && !ctx.db.get(keys.resetPending(did)),
    403,
  )
  return { ok: true }
})
