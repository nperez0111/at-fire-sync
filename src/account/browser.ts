import { keys } from '../core/keys.ts'
import { setCookie, type H3Event } from 'h3'
import { hash, random } from '../core/crypto.ts'
import { Failure } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { lookupHandle } from './handle.ts'
import { continuityBinding } from './page-binding.ts'
import { perAccount } from './pending.ts'
import { canSignIn, type SignupPolicy } from './signups.ts'
import { markChecked, recentlyChecked } from '../oauth/checks.ts'

export const browserLifetime = 365 * 86400
const restoreOnce = perAccount<boolean>()

type BrowserConfig = Pick<Context, 'db' | 'oauth'> & { signups: SignupPolicy }

// A session issued before registration closed may still be waiting for setup.
// Treat it as signed out before renewing it or contacting the provider.
export async function browserDid({ db, signups }: BrowserConfig, browser: string) {
  const did = await db.get(keys.browser(browser))
  if (did && signups && !(await canSignIn(db, signups, did))) return
  return did
}

function cookie(event: H3Event, name: string, value: string) {
  setCookie(event, name, value, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: name === '__Host-session' ? browserLifetime : 600,
  })
}

export async function checkBrowser(
  { db, oauth }: Pick<Context, 'db' | 'oauth'>,
  did: string,
  path: string,
  timings?: Context['timings'],
) {
  // Join an outstanding check even if a concurrent Sync request just succeeded.
  const start = performance.now()
  const restored = await restoreOnce(db, did, async () => {
    if (recentlyChecked(db, did) || !(await db.get(keys.at(did)))) return false
    if (path === '/api/connect' || (path === '/api/pair' && (await db.get(keys.link(did)))))
      void lookupHandle({ db, oauth }, did).catch(() => {})
    await oauth.restore(did).catch(() => {})
    if (await db.get(keys.at(did))) markChecked(db, did)
    return true
  })
  if (restored && timings) timings.restore = performance.now() - start
}

export async function renewBrowser(
  event: H3Event,
  config: BrowserConfig,
  sid: string,
  timings?: Context['timings'],
  signal?: AbortSignal,
) {
  // The revocation check may be shared with another request. Stop waiting
  // before renewal so its late completion cannot issue a cookie or render data.
  signal?.throwIfAborted()
  const browser = hash(sid)
  const key = keys.browser(browser)
  const pending = browserDid(config, browser).then(async (did) => {
    if (!did) return false
    await checkBrowser(config, did, event.url.pathname, timings)
    return true
  })
  const checked = signal
    ? await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Failure(503)), { once: true })
        }),
      ])
    : await pending
  if (checked && (await config.db.get(key))) {
    await config.db.renew(key, browserLifetime)
    await config.db.renew(keys.continuity(browser), browserLifetime)
    cookie(event, '__Host-session', sid)
  }
}

export async function session(
  ctx: Context,
  event: H3Event,
  did: string,
  mobile: unknown,
  path: string,
  reauthenticate = false,
) {
  const sid = random()
  const browser = hash(sid)
  if (ctx.browser) {
    const previous = keys.browser(ctx.browser)
    const draft = keys.setupDraft(ctx.browser)
    // Recheck the predecessor under the account lock after OAuth completes.
    // Never carry the short-lived recovery capability across a login.
    if ((await ctx.db.get(previous)) === did) {
      if (reauthenticate && ctx.did === did && !(await ctx.db.get(keys.resetPending(did)))) {
        await ctx.db.set(keys.continuity(browser), await continuityBinding(ctx), browserLifetime)
      }
      if (!(await ctx.db.get(keys.link(did)))) {
        const value = await ctx.db.get(draft)
        if (value) await ctx.db.set(keys.setupDraft(browser), value, browserLifetime)
      }
    }
    await ctx.db.del(keys.continuity(ctx.browser))
    await ctx.db.del(draft)
    await ctx.db.del(keys.unlock(ctx.browser))
    await ctx.db.del(previous)
  }
  if (mobile) await ctx.db.set(keys.mobileBrowser(browser), mobile, 600)
  // The provider just authenticated this grant. Don't restore it again on redirect.
  if (ctx.url.pathname === '/callback') markChecked(ctx.db, did)
  await ctx.db.set(keys.browser(browser), did, browserLifetime)
  return { browser, response: redirectWithCookie(event, '__Host-session', sid, path) }
}

export function redirectWithCookie(event: H3Event, name: string, value: string, location: string) {
  cookie(event, name, value)
  return new Response(null, { status: 303, headers: { location } })
}
