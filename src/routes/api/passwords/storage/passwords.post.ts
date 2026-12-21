import { protectedUpdate } from '../../../../account/collections.ts'
import { handler } from '../../../../http/handler.ts'

export default handler((ctx) => protectedUpdate(ctx, 'passwords'), { boundPostLimit: 270 * 1024 })
