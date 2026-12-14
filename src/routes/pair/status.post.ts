import { pairingStatus } from '../../firefox/qr.ts'
import { handler } from '../../http/handler.ts'

export default handler((ctx) => pairingStatus(ctx))
