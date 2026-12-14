import type { H3Event } from 'nitro'
import { Failure } from '../core/shared.ts'
import { render } from './protocol.ts'

export function failureResponse(error: unknown, event: H3Event) {
  const status = error instanceof Failure ? error.status : error instanceof SyntaxError ? 400 : 503
  if (status === 503 && error instanceof Error) console.error('Request failed:', error.name)
  const message =
    status === 404
      ? 'Page not found'
      : status === 429
        ? 'Too many attempts. Try again in a minute.'
        : event.url.pathname === '/finish' && status === 503
          ? 'Could not open your Space. Confirm that your provider supports Spaces and approve the storage permissions.'
          : 'Could not complete sign-in. Check your handle and try again in the same browser.'
  const response = event.req.headers.get('accept')?.includes('text/html')
    ? render(
        String(
          <section class="sheet">
            <h1>{message}</h1>
            <a href="/signin">Try again</a> · <a href="/setup">Setup guide</a>
          </section>,
        ),
        '',
        status,
      )
    : Response.json(0, { status })
  if (status === 503) response.headers.set('retry-after', '10')
  return response
}
