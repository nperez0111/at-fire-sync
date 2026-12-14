import { storageHandler } from '../../../../../http/handler.ts'
import { read, sync } from '../../../../../storage/sync.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, read))
