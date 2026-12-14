import { sessionKey } from '../../account/session-key.ts'
import { startPairing } from '../../firefox/qr.ts'
import { handler } from '../../http/handler.ts'

export default handler((ctx) => ({ ...startPairing(ctx), wrappingKey: sessionKey(ctx) }))
