import { startDelete } from '../../../account/reset.ts'
import { handler } from '../../../http/handler.ts'

export default handler(startDelete, { lane: 'login' })
