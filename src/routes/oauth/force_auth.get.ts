import { handler } from '../../http/handler.ts'
import { nativeLogin } from '../../firefox/native-login.ts'

export default handler(({ url }) => nativeLogin(url.searchParams))
