const base = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"

export function pagePolicy(path: string, nonce: string) {
  const policy = `${base}; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'`
  switch (path.toLowerCase().replace(/\/+$/, '')) {
    case '/signin':
      return `${policy}; connect-src 'self' https://public.api.bsky.app; img-src 'self' https://cdn.bsky.app`
    case '/bookmarks':
      return `${policy}; form-action 'none'; img-src 'self' data:`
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
