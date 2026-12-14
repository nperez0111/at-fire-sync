import { finishLogin } from '../firefox/login.ts'
import { handler } from '../http/handler.ts'

export default handler((ctx) => finishLogin(ctx, ctx.getRemote))
