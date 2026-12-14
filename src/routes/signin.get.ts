import { handler } from '../http/handler.ts'
import { render } from '../http/render.ts'
import { login } from '../ui/site.tsx'

export default handler(() => render(login(), 'picker'))
