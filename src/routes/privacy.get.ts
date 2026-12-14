import { handler } from '../http/handler.ts'
import { publicPage } from '../http/public-page.ts'
import { privacy } from '../ui/site.tsx'

export default handler(
  publicPage('/privacy', () => privacy),
  { browser: 'background' },
)
