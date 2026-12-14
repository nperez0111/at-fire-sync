import { handler } from '../../http/handler.ts'
import { render } from '../../http/render.ts'
import { check } from '../../core/validation.ts'
import { hash } from '../../core/crypto.ts'
import { keys } from '../../core/keys.ts'
import { verification } from '../../ui/verification.tsx'
import { pageBinding } from '../../account/page-binding.ts'

export default handler(
  (ctx) => {
    const { db, did, origin } = ctx
    const link = did && db.get(keys.link(did))
    check(link?.origin === origin && link.did === did, 403)
    return render(verification(hash(`${link.kid}:${link.proof}`), pageBinding(ctx)))
  },
  { browser: 'renew' },
)
