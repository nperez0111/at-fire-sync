import { handler } from '../http/handler.ts'
import { render } from '../http/render.ts'
import { login } from '../ui/site.tsx'
import { isNativeClient } from '../firefox/identity.ts'
import { nativeLogin } from '../account/login.ts'

export default handler(({ url }) => {
  if (isNativeClient(url.searchParams.get('client_id'))) return nativeLogin(url.searchParams)
  return render(login(), 'picker')
})
