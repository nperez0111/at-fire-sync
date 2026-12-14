import { keys } from '../core/keys.ts'
import type { Context } from '../http/context.ts'

// Activity on another profile must never complete this sign-in.
export function onboarding(ctx: Context) {
  const { db, did, browser } = ctx
  if (!did || !browser) return
  const flow = db.get(keys.onboarding(browser))
  if (flow?.did !== did) return
  const mobile = db.get(keys.mobileSession(flow.session))
  const grant = mobile ? keys.mobileRefresh(mobile) : keys.session(flow.session)
  return { lastSuccess: db.get(grant)?.did === did ? (db.get(keys.activity(grant)) ?? null) : null }
}
