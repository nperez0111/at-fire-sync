import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/validation.ts'
import { hash } from '../../../core/crypto.ts'
import { keys } from '../../../core/keys.ts'
import { pageBinding } from '../../../account/page-binding.ts'

export default handler(
  async (ctx) => {
    const { db, did, origin } = ctx
    if (!did) return { redirect: '/signin?returnTo=/settings/recovery' }
    const link = await db.get(keys.link(did))
    if (!link) return { redirect: '/setup' }
    check(link.origin === origin && link.did === did, 403)
    return { checksum: hash(`${link.kid}:${link.proof}`), binding: pageBinding(ctx) }
  },
  { browser: 'renew' },
)
