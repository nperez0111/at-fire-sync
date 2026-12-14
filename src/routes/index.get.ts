import { desktopClient } from '../firefox/identity.ts'
import { handler } from '../http/handler.ts'
import { publicPage } from '../http/public-page.ts'
import { home } from '../ui/site.tsx'

const homepage = publicPage('/', home)
export default handler(
  (context) => {
    const params = context.url.searchParams
    if (
      params.get('context') === 'oauth_webchannel_v1' &&
      params.get('client_id') === desktopClient &&
      params.get('service') === 'sync'
    ) {
      // Zen opens the content root. Get fresh PKCE and key material via WebChannel on /connect.
      return new Response(null, { status: 303, headers: { location: '/connect' } })
    }
    return homepage(context)
  },
  { browser: 'background' },
)
