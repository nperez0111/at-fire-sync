import { handler } from '../../http/handler.ts'
import { passkey } from '../../storage/passkey.ts'

export default handler((ctx) => passkey(ctx, 'rename'))
