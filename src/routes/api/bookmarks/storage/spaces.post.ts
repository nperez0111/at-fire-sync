import { bookmarkRecords } from '../../../../account/bookmarks.ts'
import { handler } from '../../../../http/handler.ts'

export default handler((ctx) => bookmarkRecords(ctx, 'spaces'), {
  boundPostLimit: 1024 * 1024,
})
