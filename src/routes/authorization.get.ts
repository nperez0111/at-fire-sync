import { handler } from '../http/handler.ts'
import { renderPage } from '../http/render.ts'
import { login } from '../ui/site.tsx'
import { isNativeClient } from '../firefox/identity.ts'
import { nativeLogin } from '../account/login.ts'

export default handler((ctx) => {
  if (isNativeClient(ctx.url.searchParams.get('client_id'))) return nativeLogin(ctx)
  return renderPage(ctx, '/signin', login(), 'picker')
})
