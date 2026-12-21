import { OAuthCallbackError, OAuthResponseError } from '@atproto/oauth-client-node'
import type { H3Event } from 'nitro'
import { Failure, RecoveryKeyMismatch } from '../core/validation.ts'
import { StaleSession } from '../account/page-binding.ts'
import { UnsupportedFormat } from '../space/format.ts'
import { SpaceFailure } from '../space/personal.ts'

function statusOf(error: unknown) {
  return error instanceof Failure ? error.status : error instanceof SyntaxError ? 400 : 503
}

const reasons = {
  expired:
    'This request expired or no longer matches your browser session. Start again in the same browser.',
  account: 'Sign in again with the same Atmosphere account you used to start this request.',
  denied: 'Sign-in was canceled or denied. Approve the request at your provider to continue.',
  provider: 'Could not verify your account with your provider. Try again shortly.',
  changed: 'Your account changed during verification. Review your account and start again.',
  pending:
    'Space deletion is incomplete. Finish erasing your Sync data before deleting this account.',
  confirm: 'Type DELETE exactly as shown to confirm.',
  invalid: 'This form is invalid. Open a fresh form and try again.',
  busy: 'Too many attempts. Try again in a minute.',
  unavailable: 'The service is temporarily unavailable. Try again shortly.',
}

export class ResetFailure extends Failure {
  constructor(
    readonly action: 'reset' | 'delete',
    error: unknown,
    readonly reason?: keyof typeof reasons,
  ) {
    super(statusOf(error))
  }
}

function resetReason(error: unknown, status: number, path: string) {
  if (status === 429) return reasons.busy
  if (error instanceof ResetFailure && error.reason) return reasons[error.reason]
  if (status === 403) return reasons.expired
  if (status === 409) return path === '/callback' ? reasons.changed : reasons.pending
  const starting = path.endsWith('/login')
  if (status === 400) return starting ? reasons.invalid : reasons.confirm
  return starting ? reasons.provider : reasons.unavailable
}

const oauthReasons = new Map([
  ['invalid_client', 'Your provider couldn’t verify AT Fire Sync’s credentials.'],
  ['unauthorized_client', 'Your provider doesn’t allow AT Fire Sync to use this sign-in method.'],
  ['invalid_scope', 'Your provider rejected the requested permissions.'],
  ['access_denied', reasons.denied],
  [
    'invalid_grant',
    'Your provider rejected the sign-in code. It may have expired or already been used.',
  ],
  ['invalid_request', 'Your provider rejected the sign-in request.'],
  ['server_error', 'Your provider encountered an internal error.'],
  ['temporarily_unavailable', 'Your provider is temporarily unavailable.'],
])

function signInDetails(error: unknown, status: number, path: string) {
  if (status === 429) return { step: 'Check request limit' }
  const callback = path === '/callback'
  if (!callback && path !== '/login') return
  if (status === 403)
    return {
      step: callback ? 'Verify sign-in session' : 'Verify sign-in form',
      reason: callback
        ? 'This sign-in expired, was already used, or belongs to another browser. Start again in the same browser and use the newest sign-in tab.'
        : 'The sign-in form could not be verified. Open a fresh sign-in page and try again.',
    }
  if (status === 400 && !callback)
    return {
      step: 'Validate sign-in form',
      reason: 'Enter your full handle, including the domain, like alice.bsky.social.',
    }
  // Provider descriptions and exception messages can contain private request data.
  const cause = error instanceof OAuthCallbackError ? error.cause : error
  const code =
    cause instanceof OAuthResponseError
      ? cause.error
      : error instanceof OAuthCallbackError
        ? (error.params.get('error') ?? undefined)
        : undefined
  const reason = code && oauthReasons.get(code)
  return {
    step: callback ? 'Complete sign-in after redirect' : 'Start authorization',
    reason:
      reason ||
      (cause instanceof OAuthResponseError ? 'Your provider returned an error.' : undefined),
    code: reason ? code : undefined,
    providerStatus: cause instanceof OAuthResponseError ? cause.status : undefined,
  }
}

export function recordsReason(error: unknown, path: string) {
  if (error instanceof StaleSession && /^\/api\/bookmarks\/(session|space-trust)\/?$/.test(path))
    return 'stale_session'
  if (!/^\/api\/(bookmarks|inspector|passwords|devices)\//.test(path)) return
  if (error instanceof RecoveryKeyMismatch) return 'recovery_key_mismatch'
  if (error instanceof UnsupportedFormat) return 'unsupported_format'
  if (error instanceof SpaceFailure) return error.reason
}

function escape(value: string | number) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

// Protocol and form requests can fail before the Nuxt renderer is available.
function errorPage(
  status: number,
  title: string,
  step: string,
  reason?: string,
  target = '/signin',
  detail?: ReturnType<typeof signInDetails>,
) {
  const details = `<details class="error-details"><summary>Error details</summary><dl>
    <dt>Step</dt><dd>${escape(step)}</dd>
    <dt>AT Fire Sync</dt><dd>HTTP ${escape(status)}</dd>
    ${detail?.providerStatus !== undefined ? `<dt>Provider</dt><dd>HTTP ${escape(detail.providerStatus)}</dd>` : ''}
    ${detail?.code ? `<dt>OAuth error</dt><dd><code>${escape(detail.code)}</code></dd>` : ''}
    </dl></details>`
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escape(title)} · AT Fire Sync</title></head><body><main>
    <h1>${escape(title)}</h1>${reason ? `<p>${escape(reason)}</p>` : ''}
    ${status === 404 && target === '/signin' ? '' : details}
    <a href="${escape(target)}">${target === '/settings/clients' ? 'Return to devices' : 'Try again'}</a>
    ${target === '/signin' ? ' · <a href="/setup">Setup guide</a>' : ''}
    </main></body></html>`
  const response = new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
  if (status === 503) response.headers.set('retry-after', '10')
  return response
}

export function failureResponse(
  error: unknown,
  event: H3Event,
  code: ReturnType<typeof recordsReason>,
) {
  const status = statusOf(error)
  const path = event.url.pathname
  if (code) {
    // Let an active browser view revoke access before the body arrives.
    const response = Response.json({ code }, { status, headers: { 'X-AT-Sync-Error': code } })
    if (status === 503) response.headers.set('retry-after', '10')
    return response
  }
  if (error instanceof UnsupportedFormat && (path === '/finish' || path === '/pair/start'))
    return Response.json({ code: 'unsupported_format' }, { status })
  const action =
    error instanceof ResetFailure
      ? error.action
      : path === '/reset' || path === '/reset/login'
        ? 'reset'
        : path === '/settings/delete' || path === '/settings/delete/login'
          ? 'delete'
          : undefined
  if (action && event.req.headers.get('accept')?.includes('text/html')) {
    return errorPage(
      status,
      action === 'reset' ? 'Could not reset Sync' : 'Could not delete your account',
      action === 'reset' ? 'Reset Sync' : 'Delete account',
      resetReason(error, status, path),
      action === 'reset' ? '/reset' : '/settings/delete',
    )
  }
  if (
    event.url.pathname === '/settings/rename' &&
    event.req.headers.get('accept')?.includes('text/html')
  ) {
    const reason =
      status === 403
        ? 'Sign in again to manage your devices.'
        : status === 400
          ? 'Enter a name with 1 to 80 visible characters.'
          : status === 404
            ? 'This device is no longer listed.'
            : 'Please try again shortly.'
    return errorPage(
      status,
      'Couldn’t rename this device',
      'Rename device',
      reason,
      '/settings/clients',
    )
  }
  const message =
    status === 404
      ? 'Page not found'
      : status === 429
        ? 'Too many attempts. Try again in a minute.'
        : event.url.pathname === '/finish' && status === 503
          ? 'Could not open your Space. Confirm that your provider supports Spaces and approve the storage permissions.'
          : 'Could not complete sign-in.'
  const detail = signInDetails(error, status, path)
  const mismatch =
    error instanceof RecoveryKeyMismatch &&
    (event.url.pathname === '/finish' || event.url.pathname === '/pair/start')
  if (event.req.headers.get('accept')?.includes('text/html'))
    return errorPage(
      status,
      message,
      detail?.step ?? (path === '/finish' ? 'Open Firefox Space' : 'Complete sign-in'),
      detail?.reason,
      '/signin',
      detail,
    )
  const response = Response.json(mismatch ? { code: 'recovery_key_mismatch' } : 0, { status })
  if (status === 503) response.headers.set('retry-after', '10')
  return response
}
