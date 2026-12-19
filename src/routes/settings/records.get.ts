import { pageBinding } from '../../account/page-binding.ts'
import { keys } from '../../core/keys.ts'
import { handler } from '../../http/handler.ts'
import { pagePolicy, render } from '../../http/render.ts'
import { records } from '../../ui/records.tsx'

export default handler(
  async (ctx) => {
    const { db, did, origin } = ctx
    const link = did && (await db.get(keys.link(did)))
    if (!did || (link && (link.did !== did || link.origin !== origin)))
      return new Response(null, { status: 303, headers: { location: '/settings' } })
    const response = render(
      records({ did, keyId: link?.kid ?? '', binding: pageBinding(ctx) }),
      'key',
    )
    response.headers.set(
      'content-security-policy',
      `${pagePolicy}; form-action 'none'; img-src 'self' data:`,
    )
    return response
  },
  { browser: 'renew' },
)
