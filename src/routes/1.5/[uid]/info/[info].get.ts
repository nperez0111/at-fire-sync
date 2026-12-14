import { storageHandler } from '../../../../http/handler.ts'
import { info, sync } from '../../../../storage/sync.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, info))
