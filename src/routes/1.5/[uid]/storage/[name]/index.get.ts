import { storageHandler } from '../../../../../http/handler.ts'
import { list, sync } from '../../../../../storage/sync.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, list))
