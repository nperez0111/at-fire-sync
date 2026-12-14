import { handler } from '../../http/handler.ts'
import { publicPage } from '../../http/public-page.ts'
import { setup } from '../../ui/setup.tsx'

export default handler(publicPage('/setup/android', setup), { browser: 'background' })
