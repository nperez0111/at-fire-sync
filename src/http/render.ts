import { page } from '../ui/site.tsx'
import type { Reply } from './context.ts'
import { ProtocolReply } from './protocol.ts'
export const pagePolicy =
  "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
type PageKind = 'picker' | 'key' | 'dashboard' | 'standard'
export function html(res: Reply, content: string, kind: PageKind = 'standard') {
  // Only the handle picker needs third-party resources. Keep key entry same-origin.
  if (kind === 'picker') {
    res.setHeader(
      'content-security-policy',
      `${pagePolicy}; connect-src 'self' https://typeahead.waow.tech; img-src 'self' https://cdn.bsky.app`,
    )
  } else if (kind === 'key') {
    res.setHeader('content-security-policy', `${pagePolicy}; form-action 'none'`)
  }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end(page(content, { dashboard: kind === 'dashboard' }))
}
export function render(content: string, kind: PageKind = 'standard', status = 200) {
  const reply = new ProtocolReply()
  reply.statusCode = status
  html(reply, content, kind)
  return reply.response()
}
