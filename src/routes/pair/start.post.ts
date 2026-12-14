import { startPairing } from '../../firefox/qr.ts'
import { handler } from '../../http/handler.ts'

export default handler((ctx) => startPairing(ctx))
