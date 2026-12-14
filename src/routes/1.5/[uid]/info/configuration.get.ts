import { check } from '../../../../core/validation.ts'
import { storageHandler } from '../../../../http/handler.ts'
import { limits } from '../../../../storage/limits.ts'
import { storageTarget } from '../../../../storage/sync.ts'

export default storageHandler(async (ctx, event) => {
  const { url } = storageTarget(ctx, event)
  check(!url.pathname.includes('%'), 404)
  ctx.res.setHeader('X-Last-Modified', '0.00')
  return limits
})
