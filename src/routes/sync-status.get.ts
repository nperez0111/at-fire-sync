import { onboarding } from '../account/onboarding.ts'
import { check } from '../core/validation.ts'
import { handler } from '../http/handler.ts'

export default handler((ctx) => {
  const flow = onboarding(ctx)
  check(flow, 403)
  return flow
})
