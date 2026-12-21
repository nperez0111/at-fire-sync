const base = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"

export function secureBootstrap(html: { head: string[]; bodyAppend: string[] }, nonce: string) {
  // Rocket Loader recreates scripts without their CSP nonce. Exclude the whole
  // startup sequence, including inline config, with data-cfasync before src.
  const stamp = (chunk: string) =>
    chunk.replace(/<(script|style)(?=[\s>])/g, (_, tag) =>
      tag === 'script'
        ? `<script data-cfasync="false" nonce="${nonce}"`
        : `<style nonce="${nonce}"`,
    )
  // Never authorize page markup or body teleports.
  html.head = html.head.map(stamp)
  html.bodyAppend = html.bodyAppend.map(stamp)
}

export function pagePolicy(path: string, nonce: string) {
  const policy = `${base}; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'`
  const page = path.toLowerCase().replace(/\/+$/, '')
  if (page.startsWith('/settings/collections/')) return `${policy}; form-action 'none'`
  switch (page) {
    case '/signin':
      return `${policy}; connect-src 'self' https://public.api.bsky.app; img-src 'self' https://cdn.bsky.app`
    case '/settings/account':
    case '/settings/clients':
      return `${policy}; form-action 'self'`
    case '/settings':
    case '/bookmarks':
    case '/zen':
      return `${policy}; img-src 'self' data:; form-action 'none'`
    case '/history':
    case '/passwords':
    case '/devices':
    case '/connect':
    case '/pair':
    case '/pair/supp':
    case '/settings/recovery':
      return `${policy}; form-action 'none'`
    default:
      return policy
  }
}

export function secureHeaders(headers: Headers) {
  headers.set('cache-control', 'no-store')
  headers.set('referrer-policy', 'same-origin')
  if (!headers.has('content-security-policy')) headers.set('content-security-policy', base)
  headers.set('x-content-type-options', 'nosniff')
  headers.set('x-frame-options', 'DENY')
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()')
}
