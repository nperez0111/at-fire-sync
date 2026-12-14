import { handler } from '../../http/handler.ts'
import { passkey } from '../../account/passkeys.ts'

export default handler((ctx) => passkey(ctx, 'remove'))
