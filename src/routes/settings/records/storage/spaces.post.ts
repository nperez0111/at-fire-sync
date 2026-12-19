import { explorerRecords } from '../../../../account/records.ts'
import { handler } from '../../../../http/handler.ts'
import { check } from '../../../../core/validation.ts'

export default handler(
  (ctx) => {
    check(ctx.req.headers['x-bookmark-library'] === 'zen', 403)
    return explorerRecords(ctx, 'spaces')
  },
  { boundPostLimit: 1024 * 1024 },
)
