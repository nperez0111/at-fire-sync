import { explorerRecords } from '../../../../account/records.ts'
import { handler } from '../../../../http/handler.ts'

export default handler((ctx, event) => explorerRecords(ctx, event.context.params?.name))
