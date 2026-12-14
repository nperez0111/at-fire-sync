import { desktopClient } from '../firefox/identity.ts'
import { handler } from '../http/handler.ts'
import { render } from '../http/protocol.ts'
import { home } from '../ui/site.tsx'

export default handler(({ url }) => {
  const params = url.searchParams
  if (
    params.get('context') === 'oauth_webchannel_v1' &&
    params.get('client_id') === desktopClient &&
    params.get('service') === 'sync'
  ) {
    // Zen opens the content root. Get fresh PKCE and key material via WebChannel on /connect.
    return new Response(null, { status: 303, headers: { location: '/connect' } })
  }
  return render(home(), '/')
})
