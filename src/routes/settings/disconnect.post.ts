import { updateDevice } from '../../account/settings.ts'
import { handler } from '../../http/handler.ts'

export default handler((ctx) => updateDevice(ctx, 'disconnect'))
