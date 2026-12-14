import { showReset } from '../../account/reset.ts'
import { handler } from '../../http/handler.ts'

export default handler(showReset, { browser: 'renew' })
