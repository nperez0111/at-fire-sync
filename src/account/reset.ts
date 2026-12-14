import { keys } from '../core/keys.ts'
import type { H3Event } from 'nitro'
import { check, Failure } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { locked } from '../core/lock.ts'
import type { RequestContext } from '../http/context.ts'
import { render, renderPage } from '../http/render.ts'
import { accountIntro } from '../ui/site.tsx'
import { ResetFailure } from '../http/errors.tsx'
import { ProviderFailure } from '../space/remote.ts'
import { requireSpaceGrant } from '../oauth/preflight.ts'
import { authorization } from '../oauth/client.ts'
import { redirectWithCookie, session } from './browser.ts'
import { planReset } from '../space/reset.ts'
import { resetPage } from '../ui/reset.tsx'
import { deletePage, deletedPage } from '../ui/delete.tsx'
import { clearBrowser, revokeAccount } from './revoke.ts'

type Action = 'reset' | 'delete'
const startKeys = { reset: keys.resetStart, delete: keys.deleteStart }
const paths = { reset: '/reset', delete: '/settings/delete' } as const

function account({ did, db, browser, origin }: RequestContext) {
  check(did && browser && db.get(keys.browser(browser)) === did, 403)
  const link = db.get(keys.link(did))
  check(!link || (link.did === did && link.origin === origin), 403)
  return { did, browser, binding: link ? hash(link.secret) : null }
}

function form(ctx: RequestContext, expected?: string) {
  const data = new URLSearchParams(ctx.body)
  check(
    ctx.req.headers.origin === ctx.origin &&
      expected &&
      data.getAll('csrf').length === 1 &&
      data.get('csrf') === expected,
    403,
  )
  return data
}

function show(ctx: RequestContext, action: Action) {
  if (!ctx.did) return renderPage(ctx, paths[action], accountIntro(paths[action]))
  const { did, browser, binding } = account(ctx)
  const ticket = ctx.db.get(keys.resetAuth(browser))
  const auth =
    ticket?.action === action && ticket.did === did && ticket.binding === binding
      ? ticket
      : undefined
  const csrf = auth?.csrf ?? random()
  if (!auth) ctx.db.set(startKeys[action](browser), csrf, 600)
  const pending = !!ctx.db.get(keys.resetPending(did))
  return renderPage(
    ctx,
    paths[action],
    action === 'delete'
      ? deletePage(did, csrf, pending, auth?.erase)
      : resetPage(did, csrf, !!auth, pending),
  )
}

async function start(ctx: RequestContext, event: H3Event, action: Action) {
  const owner = account(ctx)
  const key = startKeys[action](owner.browser)
  const data = form(ctx, ctx.db.get(key))
  const option = data.getAll('space')
  check(!option.length || (action === 'delete' && option.length === 1 && option[0] === 'erase'))
  const erase = action === 'reset' || option.length === 1
  check(erase || !ctx.db.get(keys.resetPending(owner.did)), 409)
  ctx.db.del(key)
  const state = (action === 'delete' ? 'reset-delete-' : 'reset-') + random()
  ctx.db.set(keys.resetFlow(hash(state)), { ...owner, action, erase }, 600)
  const url = await ctx.oauth.authorize(owner.did, { scope: ctx.scope, state, prompt: 'login' })
  return redirectWithCookie(event, '__Host-flow', state, url.href)
}

function revision(records: Map<string, string>) {
  return hash(JSON.stringify([...records].sort()))
}

function retry(action: Action, { error, changed }: { error?: unknown; changed?: boolean }) {
  const message = changed
    ? 'Your Sync data changed while you were confirming. Pause Sync on other devices and try again.'
    : error instanceof ProviderFailure && error.reason === 'authorization'
      ? 'Sign in again and allow access to your personal Firefox Space.'
      : 'Could not check the records in your personal Firefox Space. Try again shortly.'
  return render(
    `<section class="sheet"><h1>Could not verify your Firefox Space</h1>
    <p>${message} No data was deleted by this attempt.</p>
    <a href="${paths[action]}">Try again</a></section>`,
    'standard',
    changed ? 409 : 503,
  )
}

export async function resetCallback(ctx: RequestContext, event: H3Event, state: string) {
  const { db, oauth } = ctx
  const { did, browser, binding } = account(ctx)
  const key = keys.resetFlow(hash(state))
  const flow = db.get(key)
  check(flow?.did === did && flow.browser === browser && flow.binding === binding, 403)
  const { action, erase }: { action: Action; erase: boolean } = flow
  check(
    (action === 'reset' && erase === true) || (action === 'delete' && typeof erase === 'boolean'),
    403,
  )
  db.del(key)
  let result
  try {
    result = await authorization.run({ did, browser }, () => oauth.callback(ctx.url.searchParams))
  } catch (error) {
    if (db.get(keys.browser(browser)) !== did) throw new ResetFailure(action, error, 'expired')
    if (ctx.url.searchParams.get('error') === 'access_denied')
      throw new ResetFailure(action, error, 'denied')
    // The SDK may wrap a grant-store rejection. Keep the outer HTTP status.
    const cause = error instanceof Error && error.cause instanceof Failure ? error.cause : error
    const mismatch = cause instanceof Failure && cause.status === 403
    throw new ResetFailure(action, error, mismatch ? 'account' : 'provider')
  }
  if (result.session.did !== did) throw new ResetFailure(action, new Failure(403), 'account')
  let plan
  if (erase) {
    try {
      await requireSpaceGrant(result.session)
      plan = await planReset(await ctx.getRemote(oauth, did), did)
    } catch (error) {
      return retry(action, { error })
    }
  }
  check(account(ctx).binding === binding, 409)
  const mobile = db.get(keys.mobileBrowser(browser))
  clearBrowser(db, browser)
  const fresh = session(ctx, event, did, mobile, paths[action])
  db.set(
    keys.resetAuth(fresh.browser),
    { did, binding, csrf: random(), action, erase, revision: plan && revision(plan.records) },
    300,
  )
  return fresh.response
}

function confirm(ctx: RequestContext, event: H3Event, action: Action) {
  const { db, oauth } = ctx
  const { did, browser, binding } = account(ctx)
  const key = keys.resetAuth(browser)
  const ticket = db.get(key)
  const data = form(ctx, ticket?.csrf)
  check(ticket.action === action && ticket.did === did && ticket.binding === binding, 403)
  if (action === 'delete' && data.has('cancel')) {
    db.del(key)
    return new Response(null, { status: 303, headers: { location: '/settings' } })
  }
  check(!data.has('space'))
  check(data.getAll('confirm').length === 1 && data.get('confirm') === 'DELETE')
  return locked(keys.link(did), () =>
    locked('sync:' + did, async () => {
      check(account(ctx).binding === binding && db.get(key)?.csrf === ticket.csrf, 403)
      db.del(key)
      if (!ticket.erase) {
        check(action === 'delete' && ticket.erase === false && !db.get(keys.resetPending(did)), 409)
        revokeAccount(db, did, 'delete')
        return deleted(false)
      }
      let plan
      try {
        plan = await planReset(await ctx.getRemote(oauth, did), did)
      } catch (error) {
        return retry(action, { error })
      }
      if (revision(plan.records) !== ticket.revision) return retry(action, { changed: true })
      check(account(ctx).binding === binding, 403)
      const mobile = db.get(keys.mobileBrowser(browser))
      // Persist the fence before the first potentially ambiguous remote mutation.
      revokeAccount(db, did, 'pending')
      try {
        await plan.erase()
        revokeAccount(db, did, action)
      } catch {
        return session(ctx, event, did, mobile, paths[action]).response
      }
      if (action === 'delete') return deleted(true)
      const fresh = session(ctx, event, did, mobile, '/connect')
      db.set(keys.resetComplete(fresh.browser), true, 600)
      return fresh.response
    }),
  )
}

function deleted(erased: boolean) {
  const response = render(deletedPage(erased))
  response.headers.set(
    'Set-Cookie',
    '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
  )
  response.headers.append(
    'Set-Cookie',
    '__Host-flow=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
  )
  return response
}

export const showReset = (ctx: RequestContext) => show(ctx, 'reset')
export const showDelete = (ctx: RequestContext) => show(ctx, 'delete')
export const startReset = (ctx: RequestContext, event: H3Event) => start(ctx, event, 'reset')
export const startDelete = (ctx: RequestContext, event: H3Event) => start(ctx, event, 'delete')
export const confirmReset = (ctx: RequestContext, event: H3Event) => confirm(ctx, event, 'reset')
export const confirmDelete = (ctx: RequestContext, event: H3Event) => confirm(ctx, event, 'delete')
