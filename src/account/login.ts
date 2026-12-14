import { keys } from '../core/keys.ts'
import { getCookie, type H3Event } from 'h3'
import type { RequestContext } from '../http/context.ts'
import { resetCallback } from './reset.ts'
import { authorization, currentLogin } from '../oauth/client.ts'
import { preflight } from '../oauth/preflight.ts'
import { render } from '../http/render.ts'
import { login } from '../ui/site.tsx'
import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { nativeRequest } from '../firefox/native.ts'
import { redirectWithCookie, session } from './browser.ts'

export async function startLogin({ db, oauth, scope, body }: RequestContext, event: H3Event) {
  const form = new URLSearchParams(body)
  const handle = form.get('handle')?.trim().replace(/^@/, '').toLowerCase()
  check(handle && handle.length <= 253 && /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(handle))
  const flow = random()
  db.set(keys.loginStart(hash(flow)), Date.now(), 600)
  const mobile = form.get('mobile')
  const target = form.get('return') || ''
  if (!mobile && ['/settings', '/settings/clients', '/pair'].includes(target))
    db.set(keys.returnTo(hash(flow)), target, 600)
  if (mobile) {
    check(mobile.length <= 8192)
    db.set(
      keys.mobileFlow(hash(flow)),
      nativeRequest(new URLSearchParams(Buffer.from(mobile, 'base64url').toString())),
      600,
    )
  }
  const dest = await oauth.authorize(handle, { scope, state: flow })
  return redirectWithCookie(event, '__Host-flow', flow, dest.href)
}

export async function callback(ctx: RequestContext, event: H3Event) {
  const { db, url, oauth } = ctx
  const state = getCookie(event, '__Host-flow')
  const param = url.searchParams.get('state')
  check(
    state &&
      param &&
      url.searchParams.getAll('state').length === 1 &&
      db.get(keys.state(param))?.appState === state,
    403,
  )
  if (state.startsWith('reset-')) return resetCallback(ctx, event, state)
  const started = db.get(keys.loginStart(hash(state))) ?? 0
  const result = await authorization.run({ started }, () => oauth.callback(url.searchParams))
  // The account isn't known at /login. Don't turn an older, still outstanding
  // OAuth flow into a new browser session after that account has been reset.
  db.del(keys.loginStart(hash(state)))
  const current = () => currentLogin(db, result.session.did, started)
  current()
  const target = db.get(keys.returnTo(hash(state)))
  db.del(keys.returnTo(hash(state)))
  const mobile = db.get(keys.mobileFlow(hash(state)))
  if (mobile) db.del(keys.mobileFlow(hash(state)))
  // Keep device revocation available even when the PDS is offline.
  if (target !== '/settings' && target !== '/settings/clients') {
    const flow = mobile ? 'mobile' : target === '/pair' ? 'pair' : 'signin'
    const failure = await preflight(ctx, result.session, flow)
    if (failure) return preflightError(flow, failure === 'denied')
    current()
  }
  return session(ctx, event, result.session.did, mobile, target || '/connect').response
}

function preflightError(flow: 'mobile' | 'pair' | 'signin', denied: boolean) {
  const message = denied
    ? 'Sign in again and allow AT Fire Sync to create and access your Firefox Space.'
    : 'Check that your AT account provider supports Spaces and try again later.'
  const retry =
    flow === 'mobile' ? 'Restart sign-in from Firefox.' : `<a href="/${flow}">Try again</a>`
  return render(
    `<section class="sheet"><h1>Could not access your Firefox Space</h1>
       <p>${message}</p>${retry} · <a href="/setup">Setup guide</a></section>`,
    'standard',
    denied ? 403 : 503,
  )
}

export function nativeLogin(params: URLSearchParams) {
  nativeRequest(params)
  return render(login(undefined, Buffer.from(params.toString()).toString('base64url')), 'picker')
}
