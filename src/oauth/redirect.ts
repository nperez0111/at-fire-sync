import { setCookie, type H3Event } from 'h3'
import { hash, random, type Context } from '../core/shared.ts'
import { lookupHandle } from '../account/handle.ts'
import { perAccount } from '../account/pending.ts'

const browserLifetime = 365 * 86400
const restoreOnce = perAccount<void>()

function cookie(event: H3Event, name: string, value: string) {
  setCookie(event, name, value, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: name === '__Host-session' ? browserLifetime : 600,
  })
}

// Public pages can start this work without renewing the cookie or reading private pages.
export async function checkBrowser(
  { db, oauth }: Pick<Context, 'db' | 'oauth'>,
  sid: string,
  path: string,
  timings?: Context['timings'],
) {
  const key = 'browser:' + hash(sid)
  const did = db.get(key)
  if (did) {
    if (!db.get('checked:' + did) && db.get('at:' + did)) {
      if (path === '/connect' || (path === '/pair' && db.get('link:' + did)))
        void lookupHandle({ db, oauth }, did).catch(() => {})
      // Don't let parallel page loads bypass an outstanding revocation check.
      const start = performance.now()
      await restoreOnce(db, did, async () => {
        // A transient outage shouldn't prevent local device management.
        // A revoked grant is handled by grantStore.del.
        await oauth.restore(did).catch(() => {})
        if (db.get('at:' + did)) db.set('checked:' + did, true, 300)
      })
      if (timings) timings.restore = performance.now() - start
      if (db.get(key) !== did) return
    }
    return key
  }
}

export async function renewBrowser(
  event: H3Event,
  config: Pick<Context, 'db' | 'oauth'>,
  sid: string,
  timings?: Context['timings'],
) {
  const key = await checkBrowser(config, sid, event.url.pathname, timings)
  if (key && config.db.get(key)) {
    config.db.renew(key, browserLifetime)
    cookie(event, '__Host-session', sid)
  }
}

export function session(ctx: Context, event: H3Event, did: string, ios: unknown, path: string) {
  const sid = random()
  const browser = hash(sid)
  if (ctx.browser) ctx.db.del('browser:' + ctx.browser)
  if (ios) ctx.db.set('ios-browser:' + browser, ios, 600)
  // The provider just authenticated this grant. Don't restore it again on redirect.
  if (ctx.url.pathname === '/callback') ctx.db.set('checked:' + did, true, 300)
  ctx.db.set('browser:' + browser, did, browserLifetime)
  return { browser, response: redirectWithCookie(event, '__Host-session', sid, path) }
}

export function redirectWithCookie(event: H3Event, name: string, value: string, location: string) {
  cookie(event, name, value)
  return new Response(null, { status: 303, headers: { location } })
}
