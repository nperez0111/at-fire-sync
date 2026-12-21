import { signinPage } from '../../account/login.ts'
import { handler } from '../../http/handler.ts'

export default handler(async (ctx, event) => {
  const page = await signinPage(ctx, event)
  return ctx.signups === null ? page : { ...page, closed: true }
})
