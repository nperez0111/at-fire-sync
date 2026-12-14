import { keys } from '../core/keys.ts'
import { setCookie, type H3Event } from 'h3'
import { hash, random } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'
import { lookupHandle } from './handle.ts'
import { perAccount } from './pending.ts'
import { markChecked, recentlyChecked } from '../oauth/checks.ts'

export const browserLifetime = 365 * 86400
const restoreOnce = perAccount<boolean>()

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
  const key = keys.browser(hash(sid))
  const did = db.get(key)
  if (did) {
    // Join an outstanding check even if a concurrent Sync request just succeeded.
    const start = performance.now()
    const restored = await restoreOnce(db, did, async () => {
      if (recentlyChecked(db, did) || !db.get(keys.at(did))) return false
      if (path === '/connect' || (path === '/pair' && db.get(keys.link(did))))
        void lookupHandle({ db, oauth }, did).catch(() => {})
      await oauth.restore(did).catch(() => {})
      if (db.get(keys.at(did))) markChecked(db, did)
      return true
    })
    if (restored && timings) timings.restore = performance.now() - start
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

export function session(ctx: Context, event: H3Event, did: string, mobile: unknown, path: string) {
  const sid = random()
  const browser = hash(sid)
  if (ctx.browser) {
    const previous = keys.browser(ctx.browser)
    const draft = keys.setupDraft(ctx.browser)
    // Same-browser reauthentication during first setup must not replace a
    // downloaded key. Never carry an established unlock across a login.
    if (ctx.db.get(previous) === did && !ctx.db.get(keys.link(did))) {
      const value = ctx.db.get(draft)
      if (value) ctx.db.set(keys.setupDraft(browser), value, browserLifetime)
    }
    ctx.db.del(draft)
    ctx.db.del(keys.unlock(ctx.browser))
    ctx.db.del(previous)
  }
  if (mobile) ctx.db.set(keys.mobileBrowser(browser), mobile, 600)
  // The provider just authenticated this grant. Don't restore it again on redirect.
  if (ctx.url.pathname === '/callback') markChecked(ctx.db, did)
  ctx.db.set(keys.browser(browser), did, browserLifetime)
  return { browser, response: redirectWithCookie(event, '__Host-session', sid, path) }
}

export function redirectWithCookie(event: H3Event, name: string, value: string, location: string) {
  cookie(event, name, value)
  return new Response(null, { status: 303, headers: { location } })
}
