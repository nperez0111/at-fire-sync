import type { Context } from '../http/context.ts'

// Activity on another profile must never complete this sign-in.
export function onboarding(ctx: Context) {
  const { db, did, browser } = ctx
  const flow = db.get('onboarding:' + browser)
  if (!did || flow?.did !== did) return
  const mobile = db.get('ios-session:' + flow.session)
  const grant = mobile ? 'ios-refresh:' + mobile : 'session:' + flow.session
  return { lastSuccess: db.get(grant)?.did === did ? (db.get('activity:' + grant) ?? null) : null }
}
