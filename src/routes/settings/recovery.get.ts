import { handler } from '../../http/handler.ts'
import { renderPage } from '../../http/render.ts'
import { accountIntro } from '../../ui/site.tsx'
import { check } from '../../core/validation.ts'
import { hash } from '../../core/crypto.ts'
import { keys } from '../../core/keys.ts'
import { verification } from '../../ui/verification.tsx'
import { pageBinding } from '../../account/page-binding.ts'

export default handler(
  async (ctx) => {
    const { db, did, origin } = ctx
    if (!did) return renderPage(ctx, '/settings/recovery', accountIntro('/settings/recovery'))
    const link = await db.get(keys.link(did))
    check(link?.origin === origin && link.did === did, 403)
    return renderPage(
      ctx,
      '/settings/recovery',
      verification(hash(`${link.kid}:${link.proof}`), pageBinding(ctx)),
    )
  },
  { browser: 'renew' },
)
