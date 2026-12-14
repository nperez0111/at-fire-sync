import { sessionKey } from '../account/session-key.ts'
import { handler } from '../http/handler.ts'

export default handler((ctx) => ({ wrappingKey: sessionKey(ctx) }))
