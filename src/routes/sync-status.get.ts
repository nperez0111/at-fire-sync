import { onboarding } from '../account/onboarding.ts'
import { check } from '../core/validation.ts'
import { handler } from '../http/handler.ts'

export default handler(async (ctx) => {
  const flow = await onboarding(ctx)
  check(flow, 403)
  return flow
})
