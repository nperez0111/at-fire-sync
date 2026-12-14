import type { H3Event } from 'nitro'
import { check, hash, locked, random } from '../core/shared.ts'
import type { RequestContext } from '../http/handler.ts'
import { render } from '../http/protocol.ts'
import { requireSpaceGrant } from '../oauth/preflight.ts'
import { redirectWithCookie } from '../oauth/redirect.ts'
import { planReset } from '../storage/reset.ts'
import { resetPage } from '../ui/reset.tsx'
import { revokeAccount } from './revoke.ts'

function account({ did, db, browser, origin }: RequestContext) {
  check(did && browser && db.get('browser:' + browser) === did, 403)
  const link = db.get('link:' + did)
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

export function showReset(ctx: RequestContext) {
  if (!ctx.did)
    return render(
      '<section class="sheet"><a href="/signin">Sign in to Firefox first</a></section>',
      '',
      403,
    )
  const { did, browser } = account(ctx)
  const auth = ctx.db.get('reset-auth:' + browser)
  const csrf = auth?.csrf ?? random()
  if (!auth) ctx.db.set('reset-start:' + browser, csrf, 600)
  return render(resetPage(did, csrf, !!auth, !!ctx.db.get('reset-pending:' + did)), '')
}

export async function startReset(ctx: RequestContext, event: H3Event) {
  const owner = account(ctx)
  const key = 'reset-start:' + owner.browser
  form(ctx, ctx.db.get(key))
  ctx.db.del(key)
  const state = 'reset-' + random()
  ctx.db.set('reset-flow:' + hash(state), owner, 600)
  const url = await ctx.oauth.authorize(owner.did, { scope: ctx.scope, state, prompt: 'login' })
  return redirectWithCookie(event, '__Host-flow', state, url.href)
}

function session(ctx: RequestContext, event: H3Event, did: string, ios: unknown, path: string) {
  const sid = random()
  const browser = hash(sid)
  if (ios) ctx.db.set('ios-browser:' + browser, ios, 600)
  ctx.db.set('browser:' + browser, did, 600)
  return { browser, response: redirectWithCookie(event, '__Host-session', sid, path) }
}

function revision(records: Map<string, string>) {
  return hash(JSON.stringify([...records].sort()))
}

function retry(changed = false) {
  return render(
    `<section class="sheet"><h1>Reset could not be verified</h1>
    <p>${changed ? 'Your Sync data changed while you were confirming.' : 'Check that your provider allows access to your personal Firefox Space.'}
    No data was deleted by this attempt. Pause Sync on other devices and sign in again to retry.</p>
    <a href="/reset">Retry reset</a></section>`,
    '',
    changed ? 409 : 503,
  )
}

export async function resetCallback(ctx: RequestContext, event: H3Event, state: string) {
  const { db, oauth } = ctx
  const { did, browser, binding } = account(ctx)
  const key = 'reset-flow:' + hash(state)
  const flow = db.get(key)
  check(flow?.did === did && flow.browser === browser && flow.binding === binding, 403)
  db.del(key)
  const result = await oauth.callback(ctx.url.searchParams)
  check(result.session.did === did, 403)
  let plan
  try {
    await requireSpaceGrant(result.session)
    plan = await planReset(await ctx.getRemote(oauth, did), did)
  } catch {
    return retry()
  }
  check(account(ctx).binding === binding, 409)
  const ios = db.get('ios-browser:' + browser)
  db.del('browser:' + browser)
  db.del('ios-browser:' + browser)
  const fresh = session(ctx, event, did, ios, '/reset')
  db.set(
    'reset-auth:' + fresh.browser,
    { did, binding, csrf: random(), revision: revision(plan.records) },
    300,
  )
  return fresh.response
}

export function confirmReset(ctx: RequestContext, event: H3Event) {
  const { db, oauth } = ctx
  const { did, browser, binding } = account(ctx)
  const key = 'reset-auth:' + browser
  const ticket = db.get(key)
  const data = form(ctx, ticket?.csrf)
  check(ticket.did === did && ticket.binding === binding, 403)
  check(data.getAll('confirm').length === 1 && data.get('confirm') === 'DELETE')
  return locked('link:' + did, () =>
    locked('sync:' + did, async () => {
      check(account(ctx).binding === binding && db.get(key)?.csrf === ticket.csrf, 403)
      db.del(key)
      let plan
      try {
        plan = await planReset(await ctx.getRemote(oauth, did), did)
      } catch {
        return retry()
      }
      if (revision(plan.records) !== ticket.revision) return retry(true)
      check(account(ctx).binding === binding, 403)
      const ios = db.get('ios-browser:' + browser)
      // Persist the fence before the first potentially ambiguous remote mutation.
      revokeAccount(db, did, true)
      try {
        await plan.erase()
        revokeAccount(db, did, false)
      } catch {
        return session(ctx, event, did, ios, '/reset').response
      }
      const fresh = session(ctx, event, did, ios, '/connect')
      db.set('reset-complete:' + fresh.browser, true, 600)
      return fresh.response
    }),
  )
}
