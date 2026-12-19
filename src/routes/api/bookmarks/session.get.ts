import { pageBinding } from '../../../account/page-binding.ts'
import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/validation.ts'

// Check the tab's original session after suspension without renewing it or opening the Space.
export default handler((ctx) => {
  check(ctx.req.headers['x-account-binding'] === pageBinding(ctx), 403)
  return new Response(null, { status: 204 })
})
