import { inspectorRecords } from '../../../../account/collections.ts'
import { handler } from '../../../../http/handler.ts'

export default handler((ctx) => inspectorRecords(ctx, true), { boundPostLimit: 270 * 1024 })
