import { handler } from '../../../http/handler.ts'
import { check } from '../../../core/validation.ts'
import { hash } from '../../../core/crypto.ts'
import { keys } from '../../../core/keys.ts'
import { workspaceData } from '../../../account/settings.ts'

export default handler(
  async (ctx) => {
    const { db, did, origin } = ctx
    if (!did) return { redirect: '/signin?returnTo=/settings/recovery' }
    const link = await db.get(keys.link(did))
    if (!link) return { unlinked: true }
    check(link.origin === origin && link.did === did, 403)
    return { checksum: hash(`${link.kid}:${link.proof}`), ...(await workspaceData(ctx, did, link)) }
  },
  { browser: 'renew' },
)
