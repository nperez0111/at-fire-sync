import { handler } from '../http/handler.ts'
import { isNativeClient } from '../firefox/identity.ts'
import { nativeLogin } from '../account/login.ts'

export default handler((ctx, event) => {
  if (isNativeClient(ctx.url.searchParams.get('client_id'))) return nativeLogin(ctx, event)
  return new Response(null, { status: 303, headers: { location: '/signin' } })
})
