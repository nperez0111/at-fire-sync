import { bookmarkRecords } from '../../../../account/bookmarks.ts'
import { handler } from '../../../../http/handler.ts'

export default handler((ctx) => bookmarkRecords(ctx, 'bookmarks'))
