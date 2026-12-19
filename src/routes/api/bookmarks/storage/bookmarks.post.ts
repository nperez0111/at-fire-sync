import { bookmarkRecords } from '../../../../account/bookmarks.ts'
import { handler } from '../../../../http/handler.ts'

export default handler((ctx) => bookmarkRecords(ctx, 'bookmarks'), {
  // A move can rewrite three 256 KiB encrypted records plus JSON framing.
  boundPostLimit: 1024 * 1024,
})
