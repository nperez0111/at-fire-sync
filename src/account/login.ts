import { IdentityResolverError } from '@atproto-labs/identity-resolver'
import { OAuthResolverError } from '@atproto/oauth-client-node'
import { accountTransaction } from './transaction.ts'
import { keys } from '../core/keys.ts'
import { getCookie, type H3Event } from 'h3'
import type { RequestContext } from '../http/context.ts'
import { resetCallback } from './reset.ts'
import { authorization, currentLogin, type LoginFlow } from '../oauth/client.ts'
import { preflight } from '../oauth/preflight.ts'
import { render, renderPage } from '../http/render.ts'
import { ResetFailure } from '../http/errors.tsx'
import { ErrorDetails, login } from '../ui/site.tsx'
import { check, Failure } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { nativeRequest } from '../firefox/native.ts'
import { redirectWithCookie, session } from './browser.ts'

export async function startLogin({ db, oauth, scope, body }: RequestContext, event: H3Event) {
  const form = new URLSearchParams(body)
  const handle = form.get('handle')?.trim().replace(/^@/, '').toLowerCase()
  check(handle && handle.length <= 253 && /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(handle))
  const flow = random()
  const mobile = form.get('mobile') || undefined
  const requested = form.get('return')
  const target =
    !mobile &&
    (requested === '/settings' ||
      requested === '/settings/clients' ||
      requested === '/pair' ||
      requested === '/bookmarks')
      ? requested
      : undefined
  if (mobile) check(mobile.length <= 8192)
  const native = mobile
    ? nativeRequest(new URLSearchParams(Buffer.from(mobile, 'base64url').toString()))
    : undefined
  await db.set(keys.loginFlow(hash(flow)), { started: Date.now(), target, mobile: native }, 600)
  let dest: URL
  try {
    dest = await oauth.authorize(handle, { scope, state: flow })
  } catch (error) {
    if (!(error instanceof OAuthResolverError)) throw error
    // Discovery also wraps provider and transport failures. Only a failed
    // identity check without an underlying error points to the handle.
    const unresolved = error.cause instanceof IdentityResolverError && error.cause.cause == null
    if (!event.req.headers.get('accept')?.includes('text/html')) {
      if (unresolved) throw new Failure(400)
      throw error
    }
    const response = render(
      login(target, mobile, { handle, unresolved }),
      'picker',
      unresolved ? 400 : 503,
    )
    if (!unresolved) response.headers.set('retry-after', '10')
    return response
  }
  return redirectWithCookie(event, '__Host-flow', flow, dest.href)
}

export async function callback(ctx: RequestContext, event: H3Event) {
  const { db, url, oauth } = ctx
  const state = getCookie(event, '__Host-flow')
  const param = url.searchParams.get('state')
  const expected = param && (await db.get(keys.state(param)))?.appState
  const valid = param && expected === state && url.searchParams.getAll('state').length === 1
  // An unmatched state can select only the retry page, never authorize a callback.
  const hint = typeof expected === 'string' && expected ? expected : state
  if (hint?.startsWith('reset-')) {
    const flow = await db.get(keys.resetFlow(hash(hint)))
    const action =
      flow?.action === 'delete' || hint.startsWith('reset-delete-') ? 'delete' : 'reset'
    if (!valid || !state) throw new ResetFailure(action, new Failure(403))
    try {
      return await resetCallback(ctx, event, state)
    } catch (error) {
      if (error instanceof ResetFailure) throw error
      throw new ResetFailure(action, error)
    }
  }
  check(valid && state, 403)
  const pending = await db.consume(keys.loginFlow(hash(state)))
  check(pending && Number.isSafeInteger(pending.started), 403)
  const { started, target, mobile } = pending
  const loginFlow: LoginFlow = { started }
  const result = await authorization.run(loginFlow, () => oauth.callback(url.searchParams))
  // The account isn't known at /login. Don't turn an older, still outstanding
  // OAuth flow into a new browser session after that account has been reset.
  const current = () => currentLogin(db, result.session.did, started)
  await current()
  // Only connection flows need a preflight. Account pages check access on use.
  if (!target || target === '/pair' || mobile) {
    const flow = mobile ? 'mobile' : target === '/pair' ? 'pair' : 'signin'
    const failure = await preflight(ctx, result.session, flow)
    if (failure) return preflightError(flow, failure === 'denied')
  }
  return accountTransaction(db, result.session.did, async () => {
    await current()
    // Refresh can revoke the newly stored grant during preflight.
    if (loginFlow.issued)
      check(
        loginFlow.issued === result.session.did && (await db.get(keys.at(loginFlow.issued))),
        403,
      )
    return (await session(ctx, event, result.session.did, mobile, target || '/connect')).response
  })
}

function preflightError(flow: 'mobile' | 'pair' | 'signin', denied: boolean) {
  const message = denied
    ? 'Sign in again and allow AT Fire Sync to create and access your Firefox Space.'
    : 'Check that your provider supports Spaces and try again later.'
  const retry =
    flow === 'mobile' ? 'Restart sign-in from Firefox.' : `<a href="/${flow}">Try again</a>`
  return render(
    `<section class="sheet"><h1>Could not access your Firefox Space</h1>
       <p>${message}</p>${ErrorDetails({ step: denied ? 'Authorize Space access' : 'Check Space availability', status: denied ? 403 : 503 })}
       ${retry} · <a href="/setup">Setup guide</a></section>`,
    'standard',
    denied ? 403 : 503,
  )
}

export function nativeLogin(ctx: RequestContext) {
  const params = ctx.url.searchParams
  nativeRequest(params)
  return renderPage(
    ctx,
    '/signin',
    login(undefined, Buffer.from(params.toString()).toString('base64url')),
    'picker',
  )
}
