import { setCookie, type H3Event } from 'h3'
import { hash, random, type Context } from '../core/shared.ts'

const browserLifetime = 365 * 86400

function cookie(event: H3Event, name: string, value: string) {
  setCookie(event, name, value, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: name === '__Host-session' ? browserLifetime : 600,
  })
}

export async function renewBrowser(
  event: H3Event,
  { db, oauth }: Pick<Context, 'db' | 'oauth'>,
  sid: string,
) {
  const key = 'browser:' + hash(sid)
  const did = db.get(key)
  if (did) {
    if (db.get('at:' + did) && !db.get('checked:' + did)) {
      db.set('checked:' + did, true, 300)
      // A transient outage shouldn't prevent local device management.
      // A revoked grant is handled by grantStore.del.
      await oauth.restore(did).catch(() => {})
      if (db.get(key) !== did) return
    }
    db.renew(key, browserLifetime)
    cookie(event, '__Host-session', sid)
  }
}

export function session(ctx: Context, event: H3Event, did: string, ios: unknown, path: string) {
  const sid = random()
  const browser = hash(sid)
  if (ctx.browser) ctx.db.del('browser:' + ctx.browser)
  if (ios) ctx.db.set('ios-browser:' + browser, ios, 600)
  ctx.db.set('browser:' + browser, did, browserLifetime)
  return { browser, response: redirectWithCookie(event, '__Host-session', sid, path) }
}

export function redirectWithCookie(event: H3Event, name: string, value: string, location: string) {
  cookie(event, name, value)
  return new Response(null, { status: 303, headers: { location } })
}
