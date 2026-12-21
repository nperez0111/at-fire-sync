import { getCookie, type H3Event } from 'h3'
import { source } from './admission.ts'

// Keep the trusted network identity in H3's request context. No caller-supplied
// forwarding header can set it, and the API never receives other browser headers.
export function localRequest(event: H3Event, url: URL, init: RequestInit) {
  const request = Object.assign(new Request(url, { ...init, signal: event.req.signal }), {
    context: { clientAddress: source(event), service: event.context.service },
  })
  return event.app!.fetch(request)
}

export async function loadPage(event: H3Event, path: string) {
  const name = path.split('?')[0] === '/api/signin' ? '__Host-picker' : '__Host-session'
  const cookie = getCookie(event, name)
  const headers = new Headers()
  if (['/api/settings', '/api/settings/account', '/api/settings/clients'].includes(path))
    headers.set('x-defer-summary', '1')
  if (cookie && /^[\w-]+$/.test(cookie)) headers.set('cookie', `${name}=${cookie}`)
  const response = await localRequest(event, new URL(path, event.req.url), { headers })
  for (const value of response.headers.getSetCookie()) {
    if (value.startsWith('__Host-session=')) event.res.headers.append('set-cookie', value)
  }
  const retry = response.headers.get('retry-after')
  if (retry) event.res.headers.set('retry-after', retry)
  const data = response.ok ? await response.json() : undefined
  if (data && typeof data === 'object' && 'redirect' in data) {
    const target = data.redirect
    if (typeof target === 'string' && /^\/(?!\/)[\w/-]*(?:\?[^#\s\\]*)?$/.test(target))
      return new Response(null, { status: 303, headers: { location: target } })
    return new Response(null, { status: 502 })
  }
  // Nuxt's renderer receives this same context. Only the successful model goes
  // in the hydration payload, never the API response headers or error body.
  event.context.pageData = { path, status: response.status, data }
}
