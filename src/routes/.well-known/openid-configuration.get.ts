import { handler } from '../../http/handler.ts'
import { discovery } from '../../firefox/native.ts'

export default handler(({ origin }) => discovery(origin))
