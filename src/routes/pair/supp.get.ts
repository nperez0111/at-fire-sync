import { handler } from '../../http/handler.ts'
import { renderPage } from '../../http/render.ts'
import { screen } from '../../ui/pair.tsx'

export default handler((ctx) => renderPage(ctx, '/pair', screen(true), 'key'))
