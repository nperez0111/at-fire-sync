import { handler } from '../http/handler.ts'
import { isNativeClient } from '../firefox/identity.ts'
import { nativeLogin } from '../account/login.ts'

export default handler((ctx, event) => {
  if (isNativeClient(ctx.url.searchParams.get('client_id'))) return nativeLogin(ctx, event)
  const location = ctx.url.search ? '/signin?returnTo=/connect' : '/signin'
  return new Response(null, { status: 303, headers: { location } })
})
