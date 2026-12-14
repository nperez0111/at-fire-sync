import { storageHandler } from '../../../../../http/handler.ts'
import { erase, sync } from '../../../../../sync/endpoint.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, erase))
