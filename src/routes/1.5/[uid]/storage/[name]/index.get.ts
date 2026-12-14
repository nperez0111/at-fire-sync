import { storageHandler } from '../../../../../http/handler.ts'
import { list, sync } from '../../../../../sync/endpoint.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, list))
