import { protectedUpdate } from '../../../../account/collections.ts'
import { handler } from '../../../../http/handler.ts'

export default handler((ctx) => protectedUpdate(ctx, 'clients'), { boundPostLimit: 270 * 1024 })
