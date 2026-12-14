import { handler } from '../http/handler.ts'
import { render } from '../http/protocol.ts'
import { home } from '../ui/site.tsx'

export default handler(() => render(home()))
