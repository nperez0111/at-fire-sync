import { getCookie } from 'h3'
import { check, hash, random } from '../core/shared.ts'
import { handler } from '../http/handler.ts'
import { redirectWithCookie } from '../oauth/redirect.ts'

export default handler(async ({ db, url, oauth }, event) => {
  const state = getCookie(event, '__Host-flow')
  const param = url.searchParams.get('state')
  check(state && param && db.get('state:' + param)?.appState === state, 403)
  const result = await oauth.callback(url.searchParams)
  const sid = random()
  const ios = db.get('ios-flow:' + hash(state))
  if (ios) {
    db.del('ios-flow:' + hash(state))
    db.set('ios-browser:' + hash(sid), ios, 600)
  }
  db.set('browser:' + hash(sid), result.session.did, 600)
  const target = db.get('return:' + hash(state))
  db.del('return:' + hash(state))
  return redirectWithCookie(event, '__Host-session', sid, target || '/connect')
})
