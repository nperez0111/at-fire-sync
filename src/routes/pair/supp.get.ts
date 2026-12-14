import { handler } from '../../http/handler.ts'
import { render } from '../../http/render.ts'
import { screen } from '../../ui/pair.tsx'

export default handler(() => render(screen(true), 'key'))
