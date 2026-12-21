import { connectPage } from '../../account/connect.ts'
import { handler } from '../../http/handler.ts'

export default handler(connectPage, { browser: 'renew' })
