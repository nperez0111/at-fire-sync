import { handler } from '../../http/handler.ts'
import { render } from '../../http/protocol.ts'
import { check, hash } from '../../core/shared.ts'
import { verification } from '../../ui/verification.tsx'

export default handler(({ db, did, origin }) => {
  const link = did && db.get('link:' + did)
  check(link?.origin === origin && link.did === did, 403)
  return render(verification(hash(`${link.kid}:${link.proof}`)))
})
