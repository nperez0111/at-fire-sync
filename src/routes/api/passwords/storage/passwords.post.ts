import { passwordUpdate } from '../../../../account/collections.ts'
import { handler } from '../../../../http/handler.ts'

export default handler(passwordUpdate, { boundPostLimit: 270 * 1024 })
