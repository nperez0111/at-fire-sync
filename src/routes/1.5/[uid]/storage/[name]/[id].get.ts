import { storageHandler } from '../../../../../http/handler.ts'
import { read, sync } from '../../../../../sync/endpoint.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, read))
