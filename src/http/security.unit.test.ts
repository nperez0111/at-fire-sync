import { expect, test } from 'vitest'
import { pagePolicy, secureHeaders } from './security.ts'

test('only the picker may contact Bluesky; key entry cannot submit a form', () => {
  for (const path of ['/connect', '/pair/', '/pair/supp', '/settings/recovery', '/bookmarks']) {
    const policy = pagePolicy(path, 'test')
    expect(policy).toContain("form-action 'none'")
    expect(policy).not.toMatch(/bsky\.app|unsafe-inline|unsafe-eval/)
    expect(policy.includes('data:')).toBe(path === '/bookmarks')
  }
  const picker = pagePolicy('/signin', 'test')
  expect(picker).toContain("connect-src 'self' https://public.api.bsky.app")
  expect(picker).toContain("img-src 'self' https://cdn.bsky.app")
  expect(pagePolicy('/signin/other', 'test')).not.toContain('bsky.app')
})

test('error and redirect headers prevent caching and retain a document CSP when present', () => {
  const headers = new Headers({ 'cache-control': 'public' })
  secureHeaders(headers)
  expect(headers.get('cache-control')).toBe('no-store')
  expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  const policy = pagePolicy('/connect', 'test')
  headers.set('content-security-policy', policy)
  secureHeaders(headers)
  expect(headers.get('content-security-policy')).toBe(policy)
})
