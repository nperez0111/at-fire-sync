import { checkPage } from '../../account/page-binding.ts'
import { check } from '../../core/validation.ts'
import { keys } from '../../core/keys.ts'
import { handler } from '../../http/handler.ts'

// The passkey prompt can outlive the session that loaded the encrypted backup.
export default handler(async (ctx) => {
  const { did } = await checkPage(ctx)
  const [link, pending] = await Promise.all([
    ctx.db.get(keys.link(did)),
    ctx.db.get(keys.resetPending(did)),
  ])
  check(link?.origin === ctx.origin && !pending, 403)
  return { ok: true }
})
