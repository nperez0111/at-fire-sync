import { storageHandler } from '../../../../../http/handler.ts'
import { erase, sync } from '../../../../../storage/sync.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, erase))
