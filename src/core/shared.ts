import type { NodeOAuthClient } from '@atproto/oauth-client-node'
import type { Store } from './store.ts'
import type { IncomingMessage } from 'node:http'
import { page } from '../ui/site.tsx'
export { Store } from './store.ts'
export { now } from './time.ts'
export { locked } from './lock.ts'
export * from './validation.ts'
export * from './hawk.ts'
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
export type Context = {
  timings?: Partial<Record<'restore' | 'data' | 'render' | 'space', number>>
  req: Pick<IncomingMessage, 'headers' | 'method' | 'url'>
  res: Reply
  db: Store
  origin: string
  url: URL
  body: string
  did?: string
  browser?: string
  oauth: NodeOAuthClient
}

export interface Reply {
  statusCode: number
  readonly headersSent: boolean
  setHeader(name: string, value: string | number): unknown
  writeHead(status: number, headers: Record<string, string>): unknown
  end(body?: string): unknown
}
