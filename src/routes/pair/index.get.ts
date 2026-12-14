import { pairingPage } from '../../account/pairing.ts'
import { handler } from '../../http/handler.ts'

export default handler(pairingPage, { browser: 'renew' })
