import { page } from '../ui/site.tsx'
import type { Reply } from './context.ts'
import { ProtocolReply } from './protocol.ts'
export const pagePolicy =
  "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
export function html(res: Reply, content: string, path = '', dashboard = false) {
  // Only the handle picker needs third-party resources. Keep key entry same-origin.
  if (content.includes('<actor-typeahead')) {
    res.setHeader(
      'content-security-policy',
      `${pagePolicy}; connect-src 'self' https://typeahead.waow.tech; img-src 'self' https://cdn.bsky.app`,
    )
  } else if (content.includes('id="key-form"') || content.includes('id="qr-screen"')) {
    res.setHeader('content-security-policy', `${pagePolicy}; form-action 'none'`)
  }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end(page(content, path, dashboard))
}
export function render(content: string, path = '', status = 200, options?: { dashboard: boolean }) {
  const reply = new ProtocolReply()
  reply.statusCode = status
  html(reply, content, path, options?.dashboard)
  return reply.response()
}
