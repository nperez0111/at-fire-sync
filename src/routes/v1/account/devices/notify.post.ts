import { handler } from '../../../../http/handler.ts'
import { notifyDevices } from '../../../../firefox/commands.ts'

export default handler(notifyDevices)
