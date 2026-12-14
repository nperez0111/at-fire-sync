import { storageHandler } from '../../../../../http/handler.ts'
import { sync, write } from '../../../../../storage/sync.ts'

export default storageHandler(async (ctx, event) => sync(ctx, event, write))
