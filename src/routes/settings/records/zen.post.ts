import { explorerRecords } from '../../../account/records.ts'
import { handler } from '../../../http/handler.ts'

export default handler((ctx) => explorerRecords(ctx, 'spaces'))
