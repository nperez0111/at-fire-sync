import { spaceTrust } from '../../../account/space-trust.ts'
import { handler } from '../../../http/handler.ts'

export default handler(spaceTrust, { boundPostLimit: 512 })
