import { page } from '../ui/site.tsx'
import type { PagePath } from '../ui/previews.ts'
import type { Reply } from './context.ts'
import { ProtocolReply } from './protocol.ts'
export const pagePolicy =
  "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
type PageKind = 'picker' | 'key' | 'library' | 'dashboard' | 'standard'
type PageLocation = { origin: string; path: PagePath }
export function html(
  res: Reply,
  content: string,
  kind: PageKind = 'standard',
  location?: PageLocation,
) {
  // Only the handle picker needs third-party resources. Keep key entry same-origin.
  if (kind === 'picker') {
    res.setHeader(
      'content-security-policy',
      `${pagePolicy}; connect-src 'self' https://public.api.bsky.app; img-src 'self' https://cdn.bsky.app`,
    )
  } else if (kind === 'library') {
    res.setHeader(
      'content-security-policy',
      `${pagePolicy}; form-action 'none'; img-src 'self' data:`,
    )
  } else if (kind === 'key') {
    res.setHeader('content-security-policy', `${pagePolicy}; form-action 'none'`)
  }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end(page(content, { ...location, dashboard: kind === 'dashboard' }))
}
export function render(
  content: string,
  kind: PageKind = 'standard',
  status = 200,
  location?: PageLocation,
) {
  const res = new ProtocolReply()
  res.statusCode = status
  html(res, content, kind, location)
  return res.response()
}

export function renderPage(
  { origin }: { origin: string },
  path: PagePath,
  content: string,
  kind: PageKind = 'standard',
) {
  return render(content, kind, 200, { origin, path })
}
