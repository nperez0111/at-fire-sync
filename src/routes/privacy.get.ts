import { handler } from '../http/handler.ts'
import { render } from '../http/protocol.ts'
import { privacy } from '../ui/site.tsx'

export default handler(() => render(privacy, '/privacy'))
