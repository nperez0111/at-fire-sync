import { startLogin } from '../account/login.ts'
import { handler } from '../http/handler.ts'

export default handler(startLogin, { lane: 'login' })
