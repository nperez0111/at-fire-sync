import { check } from '../core/shared.ts'
import { handler } from '../http/handler.ts'

// Another device syncing the same account must never complete this sign-in.
export default handler(({ db, did, browser }) => {
  const flow = db.get('onboarding:' + browser)
  check(did && flow?.did === did, 403)
  const mobile = db.get('ios-session:' + flow.session)
  const grant = mobile ? 'ios-refresh:' + mobile : 'session:' + flow.session
  return { lastSuccess: db.get(grant)?.did === did ? (db.get('activity:' + grant) ?? null) : null }
})
