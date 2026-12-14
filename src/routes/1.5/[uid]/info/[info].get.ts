import { storageHandler } from '../../../../http/handler.ts'
import { info, sync } from '../../../../sync/endpoint.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, info))
