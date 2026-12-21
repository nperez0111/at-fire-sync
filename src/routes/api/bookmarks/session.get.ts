import { checkCurrent, pageBinding, trustBinding } from '../../../account/page-binding.ts'
import { accountTransaction } from '../../../account/transaction.ts'
import { keys } from '../../../core/keys.ts'
import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/validation.ts'

// Check the tab's original session after suspension without renewing it or opening the Space.
export default handler(async (ctx) => {
  const { db, did, browser } = ctx
  checkCurrent(did && browser)
  const binding = ctx.req.headers['x-account-binding']
  const preview = ctx.req.headers['x-library-preview']
  const trust = ctx.req.headers['x-trust-binding']
  check(preview === undefined || preview === '1')
  if (preview === '1' || trust !== undefined) {
    await accountTransaction(db, did, async () => {
      checkCurrent(binding === pageBinding(ctx) && (await db.get(keys.browser(browser))) === did)
      const link = await db.get(keys.link(did))
      if (trust !== undefined) {
        check(trust && trust === (await trustBinding(ctx, link)), 403)
      } else {
        // An unlinked preview must still be unlinked. Full Space verification
        // follows separately; this check only authorizes the local preview.
        check(link === undefined && !(await db.get(keys.resetPending(did))), 403)
      }
    })
  } else checkCurrent(binding === pageBinding(ctx))
  return new Response(null, { status: 204 })
})
