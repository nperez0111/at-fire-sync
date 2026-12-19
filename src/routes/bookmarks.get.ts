import { pageBinding } from '../account/page-binding.ts'
import { keys } from '../core/keys.ts'
import { handler } from '../http/handler.ts'
import { render } from '../http/render.ts'
import { bookmarks } from '../ui/bookmarks.tsx'
import { login } from '../ui/site.tsx'

export default handler(
  async (ctx) => {
    if (ctx.url.searchParams.has('demo')) return render(bookmarks(), 'library')
    const { did, db, origin } = ctx
    if (!did) return render(login('/bookmarks'), 'picker')
    const link = await db.get(keys.link(did))
    if (link && (link.did !== did || link.origin !== origin))
      return new Response(null, { status: 303, headers: { location: '/settings' } })
    return render(bookmarks({ did, binding: pageBinding(ctx), keyId: link?.kid }), 'library')
  },
  { browser: 'renew' },
)
