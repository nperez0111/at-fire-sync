import { pageBinding } from '../../../account/page-binding.ts'
import { keys } from '../../../core/keys.ts'
import { handler } from '../../../http/handler.ts'

export default handler(
  async (ctx) => {
    const { did, db, origin } = ctx
    if (!did) return { redirect: '/signin?returnTo=/bookmarks' }
    const link = await db.get(keys.link(did))
    if (link && (link.did !== did || link.origin !== origin)) return { redirect: '/settings' }
    return { did, binding: pageBinding(ctx), keyId: link?.kid }
  },
  { browser: 'renew' },
)
