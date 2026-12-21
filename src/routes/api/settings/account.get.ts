import { settingsPage } from '../../../account/settings.ts'
import { handler } from '../../../http/handler.ts'

export default handler((ctx) => settingsPage(ctx, '/settings/account'), { browser: 'renew' })
