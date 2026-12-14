import { beginLogin } from '../firefox/login.ts'
import { handler } from '../http/handler.ts'

export default handler((ctx) => beginLogin(ctx))
