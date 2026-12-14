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
  db.set('login-start:' + hash(flow), Date.now(), 600)
  const ios = form.get('ios')
  const target = form.get('return') || ''
  if (!ios && ['/settings', '/settings/clients', '/pair'].includes(target))
    db.set('return:' + hash(flow), target, 600)
  if (ios) {
    check(ios.length <= 8192)
    db.set(
      'ios-flow:' + hash(flow),
      nativeRequest(new URLSearchParams(Buffer.from(ios, 'base64url').toString())),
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
      db.get('state:' + param)?.appState === state,
    403,
  )
  if (state.startsWith('reset-')) return resetCallback(ctx, event, state)
  const started = db.get('login-start:' + hash(state)) ?? 0
  const result = await authorization.run({ started }, () => oauth.callback(url.searchParams))
  // The account isn't known at /login. Don't turn an older, still outstanding
  // OAuth flow into a new browser session after that account has been reset.
  db.del('login-start:' + hash(state))
  const current = () => currentLogin(db, result.session.did, started)
  current()
  const target = db.get('return:' + hash(state))
  db.del('return:' + hash(state))
  const ios = db.get('ios-flow:' + hash(state))
  if (ios) db.del('ios-flow:' + hash(state))
  // Keep device revocation available even when the PDS is offline.
  if (target !== '/settings' && target !== '/settings/clients') {
    const flow = ios ? 'mobile' : target === '/pair' ? 'pair' : 'signin'
    const failure = await preflight(ctx, result.session, flow)
    if (failure) return preflightError(flow, failure === 'denied')
    current()
  }
  return session(ctx, event, result.session.did, ios, target || '/connect').response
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
