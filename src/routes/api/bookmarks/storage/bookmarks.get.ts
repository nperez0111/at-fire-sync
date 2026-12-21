import { bookmarkRecords } from '../../../../account/collections.ts'
import { handler } from '../../../../http/handler.ts'

export default handler((ctx) => bookmarkRecords(ctx, 'bookmarks'))
