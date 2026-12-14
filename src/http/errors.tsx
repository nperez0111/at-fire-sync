import type { H3Event } from 'nitro'
import { Failure, RecoveryKeyMismatch } from '../core/validation.ts'
import { render } from './render.ts'

export function failureResponse(error: unknown, event: H3Event) {
  const status = error instanceof Failure ? error.status : error instanceof SyntaxError ? 400 : 503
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
