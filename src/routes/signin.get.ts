import { handler } from '../http/handler.ts'
import { renderPage } from '../http/render.ts'
import { login } from '../ui/site.tsx'

export default handler((ctx) => renderPage(ctx, '/signin', login(), 'picker'))
