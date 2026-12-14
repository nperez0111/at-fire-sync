import { handler } from '../http/handler.ts'
import { render } from '../http/protocol.ts'
import { setup } from '../ui/setup.tsx'

export default handler(({ origin }) => render(setup(origin), '/setup'))
