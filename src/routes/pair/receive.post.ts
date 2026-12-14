import { receivePairing } from '../../firefox/qr.ts'
import { handler } from '../../http/handler.ts'

export default handler((ctx) => receivePairing(ctx))
