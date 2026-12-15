import { accountTransaction } from './transaction.ts'
import { keys } from '../core/keys.ts'
import type { H3Event } from 'nitro'
import { check, Failure } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import type { RequestContext } from '../http/context.ts'
import { render, renderPage } from '../http/render.ts'
import { accountIntro } from '../ui/site.tsx'
import { ResetFailure } from '../http/errors.tsx'
import { ProviderFailure } from '../space/remote.ts'
import { requireSpaceGrant } from '../oauth/preflight.ts'
import { authorization } from '../oauth/client.ts'
import { redirectWithCookie, session } from './browser.ts'
import { OfflineEraseRequired, planReset } from '../space/reset.ts'
import { resetPage } from '../ui/reset.tsx'
import { deletePage, deletedPage } from '../ui/delete.tsx'
import { clearBrowser, revokeAccount } from './revoke.ts'

type Action = 'reset' | 'delete'
const startKeys = { reset: keys.resetStart, delete: keys.deleteStart }
const paths = { reset: '/reset', delete: '/settings/delete' } as const

async function account({ did, db, browser, origin }: RequestContext) {
  check(did && browser && (await db.get(keys.browser(browser))) === did, 403)
  const link = await db.get(keys.link(did))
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

async function show(ctx: RequestContext, action: Action) {
  if (!ctx.did) return renderPage(ctx, paths[action], accountIntro(paths[action]))
  return accountTransaction(ctx.db, ctx.did, async () => {
    const { did, browser, binding } = await account(ctx)
    const ticket = await ctx.db.get(keys.resetAuth(browser))
    const auth =
      ticket?.action === action && ticket.did === did && ticket.binding === binding
        ? ticket
        : undefined
    const csrf = auth?.csrf ?? random()
    if (!auth) await ctx.db.set(startKeys[action](browser), csrf, 600)
    const pending = !!(await ctx.db.get(keys.resetPending(did)))
    return renderPage(
      ctx,
      paths[action],
      action === 'delete'
        ? deletePage(did, csrf, pending, auth?.erase)
        : resetPage(did, csrf, !!auth, pending),
    )
  })
}

async function start(ctx: RequestContext, event: H3Event, action: Action) {
  check(ctx.did, 403)
  const { owner, state } = await accountTransaction(ctx.db, ctx.did, async () => {
    const owner = await account(ctx)
    const key = startKeys[action](owner.browser)
    const data = form(ctx, await ctx.db.get(key))
    const option = data.getAll('space')
    check(!option.length || (action === 'delete' && option.length === 1 && option[0] === 'erase'))
    const erase = action === 'reset' || option.length === 1
    check(erase || !(await ctx.db.get(keys.resetPending(owner.did))), 409)
    await ctx.db.del(key)
    const state = (action === 'delete' ? 'reset-delete-' : 'reset-') + random()
    await ctx.db.set(keys.resetFlow(hash(state)), { ...owner, action, erase }, 600)
    return { owner, state }
  })
  const url = await ctx.oauth.authorize(owner.did, { scope: ctx.scope, state, prompt: 'login' })
  return redirectWithCookie(event, '__Host-flow', state, url.href)
}

function retry(action: Action, { error, changed }: { error?: unknown; changed?: boolean }) {
  if (error instanceof OfflineEraseRequired)
    return render(
      `<section class="sheet"><h1>This Firefox Space needs an offline reset</h1>
      <p>No data was deleted. This older Space cannot be erased safely online.
      Contact the server operator to arrange a separate, owner-authorized offline erase.
      Never send your recovery key.</p></section>`,
      'standard',
      409,
    )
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
  check(ctx.did, 403)
  const { did, browser, binding, action, erase } = await accountTransaction(
    db,
    ctx.did,
    async () => {
      const { did, browser, binding } = await account(ctx)
      const key = keys.resetFlow(hash(state))
      const flow = await db.get(key)
      check(flow?.did === did && flow.browser === browser && flow.binding === binding, 403)
      const { action, erase }: { action: Action; erase: boolean } = flow
      check(
        (action === 'reset' && erase === true) ||
          (action === 'delete' && typeof erase === 'boolean'),
        403,
      )
      await db.del(key)
      return { did, browser, binding, action, erase }
    },
  )
  let result
  try {
    result = await authorization.run({ did, browser }, () => oauth.callback(ctx.url.searchParams))
  } catch (error) {
    if ((await db.get(keys.browser(browser))) !== did)
      throw new ResetFailure(action, error, 'expired')
    if (ctx.url.searchParams.get('error') === 'access_denied')
      throw new ResetFailure(action, error, 'denied')
    // The SDK may wrap a grant-store rejection. Keep the outer HTTP status.
    const cause = error instanceof Error && error.cause instanceof Failure ? error.cause : error
    const mismatch = cause instanceof Failure && cause.status === 403
    throw new ResetFailure(action, error, mismatch ? 'account' : 'provider')
  }
  if (result.session.did !== did) throw new ResetFailure(action, new Failure(403), 'account')
  let expectedRevision: string | undefined
  if (erase) {
    try {
      await requireSpaceGrant(result.session)
      const plan = await planReset(await ctx.getRemote(oauth, did), did)
      expectedRevision = plan.revision
      plan.close()
    } catch (error) {
      return retry(action, { error })
    }
  }
  return accountTransaction(db, did, async () => {
    check((await account(ctx)).binding === binding, 409)
    const mobile = await db.get(keys.mobileBrowser(browser))
    await clearBrowser(db, browser)
    const fresh = await session(ctx, event, did, mobile, paths[action])
    await db.set(
      keys.resetAuth(fresh.browser),
      { did, binding, csrf: random(), action, erase, revision: expectedRevision },
      300,
    )
    return fresh.response
  })
}

async function confirm(ctx: RequestContext, event: H3Event, action: Action) {
  const { db, oauth } = ctx
  const { did, browser, binding } = await account(ctx)
  const key = keys.resetAuth(browser)
  const ticket = await db.get(key)
  const data = form(ctx, ticket?.csrf)
  check(ticket.action === action && ticket.did === did && ticket.binding === binding, 403)
  if (action === 'delete' && data.has('cancel')) {
    await db.del(key)
    return new Response(null, { status: 303, headers: { location: '/settings' } })
  }
  check(!data.has('space'))
  check(data.getAll('confirm').length === 1 && data.get('confirm') === 'DELETE')
  return db.locked(keys.link(did), () =>
    db.locked('sync:' + did, async () => {
      await accountTransaction(db, did, async () => {
        check(
          (await account(ctx)).binding === binding && (await db.consume(key))?.csrf === ticket.csrf,
          403,
        )
        if (!ticket.erase) {
          check(
            action === 'delete' &&
              ticket.erase === false &&
              !(await db.get(keys.resetPending(did))),
            409,
          )
          await revokeAccount(db, did, 'delete')
        }
      })
      if (!ticket.erase) return deleted(false)
      let plan
      let target
      try {
        plan = await planReset(await ctx.getRemote(oauth, did), did)
        if (plan.revision !== ticket.revision) {
          plan.close()
          return retry(action, { changed: true })
        }
        const link = await db.get(keys.link(did))
        const pending = await db.get(keys.resetPending(did))
        const expected = link
          ? { generation: link.generation, owner: hash(link.kid) }
          : pending === true
            ? undefined
            : pending
        target = await plan.fence(expected)
      } catch (error) {
        plan?.close()
        return retry(action, { error })
      }
      // Commit the fence before the first potentially ambiguous remote mutation.
      const mobile = await accountTransaction(db, did, async () => {
        check((await account(ctx)).binding === binding, 403)
        const mobile = await db.get(keys.mobileBrowser(browser))
        await revokeAccount(db, did, 'pending')
        if (target) await db.set(keys.resetPending(did), target.binding)
        return mobile
      }).catch((error) => {
        plan.close()
        throw error
      })
      try {
        await plan.erase(target?.binding)
      } catch {
        return accountTransaction(
          db,
          did,
          async () => (await session(ctx, event, did, mobile, paths[action])).response,
        )
      }
      return accountTransaction(db, did, async () => {
        await revokeAccount(db, did, action)
        if (action === 'delete') return deleted(true)
        const fresh = await session(ctx, event, did, mobile, '/connect')
        await db.set(keys.resetComplete(fresh.browser), true, 600)
        return fresh.response
      })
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
