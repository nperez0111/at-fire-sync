import { gzipSync } from 'node:zlib'
import { page } from '../ui/site.tsx'
import type { RequestContext } from './context.ts'

// Only informational pages: no cookies, query strings or user data in the template.
export function publicPage(
  path: '/' | '/setup' | '/setup/ios' | '/setup/android' | '/privacy',
  content: (origin: string) => string,
) {
  let cached: { origin: string; html: string; gzip: Buffer } | undefined
  return ({ origin, req }: RequestContext) => {
    if (cached?.origin !== origin) {
      const html = page(content(origin), { origin, path })
      cached = { origin, html, gzip: gzipSync(html) }
    }
    const headers = new Headers({
      'content-type': 'text/html; charset=utf-8',
      vary: 'Accept-Encoding',
    })
    const gzip = req.headers['accept-encoding']?.split(',').some((value) => value.trim() === 'gzip')
    if (gzip) headers.set('content-encoding', 'gzip')
    return new Response(gzip ? new Uint8Array(cached.gzip) : cached.html, { headers })
  }
}
