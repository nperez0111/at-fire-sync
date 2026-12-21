import { IdentityResolverError } from '@atproto-labs/identity-resolver'
import { OAuthResolverError } from '@atproto/oauth-client-node'
import { accountTransaction } from './transaction.ts'
import { canSignIn } from './signups.ts'
import { keys } from '../core/keys.ts'
import { getCookie, type H3Event } from 'h3'
import type { RequestContext } from '../http/context.ts'
import { resetCallback } from './reset.ts'
import { authorization, currentLogin, type LoginFlow } from '../oauth/client.ts'
import { preflight } from '../oauth/preflight.ts'
import {
  destination,
  handleWithoutRecoveryKey,
  signinTarget,
  type SigninPage,
} from '../../shared/auth.ts'
import { ResetFailure } from '../http/errors.ts'
import { check, Failure } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { nativeRequest } from '../firefox/native.ts'
import { redirectWithCookie, session } from './browser.ts'
import {
  clearPickerCookie,
  consumePicker,
  currentPicker,
  pickerCookie,
  pickerSlot,
} from './picker.ts'

type Picker = SigninPage & { mobile?: ReturnType<typeof nativeRequest> }

// Only the public selector travels in the URL and form. Require the matching
// HttpOnly cookie too, so another tab or browser can't substitute a native flow.
async function showPicker({ db }: RequestContext, event: H3Event, page: Picker, replacing = false) {
  const cookie = random()
  const picker = hash(cookie)
  const consumed = await consumePicker(db, event)
  if (replacing && !consumed) return expiredPicker()
  await db.set(pickerSlot(picker), page, 600)
  return redirectWithCookie(event, pickerCookie, cookie, '/signin?picker=' + picker)
}

function expiredPicker() {
  return new Response(
    'Sign-in expired or was opened in another tab. Restart sign-in from Firefox.',
    {
      status: 403,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    },
  )
}

async function loadPicker(
  { db }: RequestContext,
  event: H3Event,
  picker: string,
): Promise<Picker | undefined> {
  if (currentPicker(event) !== picker) return
  return db.get(pickerSlot(picker))
}

export async function signinPage(ctx: RequestContext, event: H3Event): Promise<SigninPage> {
  const params = ctx.url.searchParams
  const picker = params.get('picker')
  if (!picker) return { target: signinTarget(params) }
  const page = await loadPicker(ctx, event, picker)
  if (!page) return { target: '/connect', error: 'expired' }
  return { picker, target: page.target, handle: page.handle, error: page.error }
}

export async function startLogin(ctx: RequestContext, event: H3Event) {
  const { db, oauth, scope, body } = ctx
  const form = new URLSearchParams(body)
  const picker = form.get('picker')
  const page = picker ? await loadPicker(ctx, event, picker) : undefined
  if (picker !== null && !page) return expiredPicker()
  const mobile = page?.mobile
  const target = page?.target ?? destination(form.get('return'))
  const handle = form.get('handle')?.trim().replace(/^@/, '').toLowerCase()
  const html = event.req.headers.get('accept')?.includes('text/html')
  if (
    !handle ||
    handle.length > 253 ||
    !handleWithoutRecoveryKey.test(handle) ||
    !/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(handle)
  ) {
    if (!html) throw new Failure(400)
    return showPicker(ctx, event, { target, mobile, error: 'handle' }, !!page)
  }
  const flow = random()
  const started = Date.now()
  let dest: URL
  try {
    dest = await oauth.authorize(handle, { scope, state: flow })
  } catch (error) {
    if (!(error instanceof OAuthResolverError)) throw error
    // Discovery also wraps provider and transport failures. Only a failed
    // identity check without an underlying error points to the handle.
    const unresolved = error.cause instanceof IdentityResolverError && error.cause.cause == null
    if (!html) {
      if (unresolved) throw new Failure(400)
      throw error
    }
    return showPicker(
      ctx,
      event,
      {
        target,
        mobile,
        handle,
        error: unresolved ? 'handle' : 'provider',
      },
      !!page,
    )
  }
  // Provider discovery may overlap a second submission, logout or expiry.
  // Only the request that consumes this picker may start a callback flow.
  const authorized = await db.transaction(async () => {
    const consumed = await consumePicker(db, event)
    if (page && !consumed) return false
    await db.set(keys.loginFlow(hash(flow)), { started, target, mobile }, 600)
    return true
  })
  if (!authorized) return expiredPicker()
  if (currentPicker(event)) clearPickerCookie(event)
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
  const { started, mobile } = pending
  const target = mobile ? '/connect' : destination(pending.target)
  const loginFlow: LoginFlow = { started, signups: ctx.signups }
  const refused = () => showPicker(ctx, event, { target, mobile, error: 'closed' })
  let result
  try {
    result = await authorization.run(loginFlow, () => oauth.callback(url.searchParams))
  } catch (error) {
    // The provider client can wrap errors from its credential store.
    if (loginFlow.refused) return refused()
    throw error
  }
  // The account isn't known at /login. Don't turn an older, still outstanding
  // OAuth flow into a new browser session after that account has been reset.
  const current = () => currentLogin(db, result.session.did, started)
  await current()
  if (!(await canSignIn(db, ctx.signups, result.session.did))) return refused()
  // Only connection flows need a preflight. Account pages check access on use.
  if (target === '/connect' || target === '/pair') {
    const flow = mobile ? 'mobile' : target === '/pair' ? 'pair' : 'signin'
    const failure = await preflight(ctx, result.session, flow)
    if (failure)
      return showPicker(ctx, event, {
        target,
        mobile,
        error: failure === 'denied' ? 'denied' : 'unavailable',
      })
  }
  return accountTransaction(db, result.session.did, async () => {
    await current()
    // Refresh can revoke the newly stored grant during preflight.
    if (loginFlow.issued)
      check(
        loginFlow.issued === result.session.did && (await db.get(keys.at(loginFlow.issued))),
        403,
      )
    return (await session(ctx, event, result.session.did, mobile, target, true)).response
  })
}

export function nativeLogin(ctx: RequestContext, event: H3Event) {
  return showPicker(ctx, event, { target: '/connect', mobile: nativeRequest(ctx.url.searchParams) })
}
