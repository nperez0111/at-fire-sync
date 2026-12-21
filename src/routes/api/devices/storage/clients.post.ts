import { deviceUpdate } from '../../../../account/collections.ts'
import { handler } from '../../../../http/handler.ts'

export default handler(deviceUpdate, { boundPostLimit: 270 * 1024 })
