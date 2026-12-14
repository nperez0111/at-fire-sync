import { getCookie } from 'h3'
import { check, hash, random } from '../core/shared.ts'
import { handler } from '../http/handler.ts'
import { preflight } from '../oauth/preflight.ts'
import { redirectWithCookie } from '../oauth/redirect.ts'

export default handler(async (ctx, event) => {
  const { db, url, oauth } = ctx
  const state = getCookie(event, '__Host-flow')
  const param = url.searchParams.get('state')
  check(state && param && db.get('state:' + param)?.appState === state, 403)
  const result = await oauth.callback(url.searchParams)
  const target = db.get('return:' + hash(state))
  db.del('return:' + hash(state))
  const ios = db.get('ios-flow:' + hash(state))
  if (ios) db.del('ios-flow:' + hash(state))
  // Keep device revocation available even when the PDS is offline.
  if (target !== '/settings' && target !== '/settings/clients') {
    const failure = await preflight(
      ctx,
      result.session,
      ios ? 'mobile' : target === '/pair' ? 'pair' : 'signin',
    )
    if (failure) return failure
  }
  const sid = random()
  if (ios) db.set('ios-browser:' + hash(sid), ios, 600)
  db.set('browser:' + hash(sid), result.session.did, 600)
  return redirectWithCookie(event, '__Host-session', sid, target || '/connect')
})
