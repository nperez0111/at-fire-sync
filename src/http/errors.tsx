import type { H3Event } from 'nitro'
import { Failure, RecoveryKeyMismatch } from '../core/validation.ts'
import { render } from './render.ts'
import { UnsupportedFormat } from '../space/format.ts'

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

export function failureResponse(error: unknown, event: H3Event) {
  const status = statusOf(error)
  const path = event.url.pathname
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
    const response = render(
      String(
        <section class="sheet">
          <h1>{action === 'reset' ? 'Could not reset Sync' : 'Could not delete your account'}</h1>
          <p>{resetReason(error, status, path)}</p>
          <a href={action === 'reset' ? '/reset' : '/settings/delete'}>Try again</a>
        </section>,
      ),
      'standard',
      status,
    )
    if (status === 503) response.headers.set('retry-after', '10')
    return response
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
    return render(
      String(
        <section class="sheet">
          <h1>Couldn’t rename this device</h1>
          <p>{reason}</p>
          <a href="/settings/clients">Return to devices</a>
        </section>,
      ),
      'standard',
      status,
    )
  }
  const message =
    status === 404
      ? 'Page not found'
      : status === 429
        ? 'Too many attempts. Try again in a minute.'
        : event.url.pathname === '/finish' && status === 503
          ? 'Could not open your Space. Confirm that your provider supports Spaces and approve the storage permissions.'
          : 'Could not complete sign-in. Check your handle and try again in the same browser.'
  const mismatch =
    error instanceof RecoveryKeyMismatch &&
    (event.url.pathname === '/finish' || event.url.pathname === '/pair/start')
  const response = event.req.headers.get('accept')?.includes('text/html')
    ? render(
        String(
          <section class="sheet">
            <h1>{message}</h1>
            <a href="/signin">Try again</a> · <a href="/setup">Setup guide</a>
          </section>,
        ),
        'standard',
        status,
      )
    : Response.json(mismatch ? { code: 'recovery_key_mismatch' } : 0, { status })
  if (status === 503) response.headers.set('retry-after', '10')
  return response
}
