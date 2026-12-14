import { handler } from '../../http/handler.ts'
import { nativeLogin } from '../../account/login.ts'

export default handler(nativeLogin)
