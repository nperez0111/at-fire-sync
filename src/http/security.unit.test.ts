import { expect, test } from 'vitest'
import { pagePolicy, secureBootstrap, secureHeaders } from './security.ts'

test('Rocket Loader skips the entire nonce-protected Nuxt startup sequence', () => {
  const html = {
    head: [
      '<script type="importmap">{}</script><script>theme()</script>',
      '<style>body{}</style><script src="/_nuxt/app.js" type="module"></script>',
    ],
    bodyPrepend: ['<script>teleport()</script>'],
    body: ['<script>page()</script>'],
    bodyAppend: [
      '<script>window.__NUXT__.config={}</script><script type="application/json">[]</script>',
    ],
  }
  secureBootstrap(html, 'fixture')
  const script = '<script data-cfasync="false" nonce="fixture"'
  expect(html.head).toEqual([
    `${script} type="importmap">{}</script>${script}>theme()</script>`,
    `<style nonce="fixture">body{}</style>${script} src="/_nuxt/app.js" type="module"></script>`,
  ])
  expect(html.bodyAppend).toEqual([
    `${script}>window.__NUXT__.config={}</script>${script} type="application/json">[]</script>`,
  ])
  expect(html.bodyPrepend).toEqual(['<script>teleport()</script>'])
  expect(html.body).toEqual(['<script>page()</script>'])
})

test('only the picker may contact Bluesky; key entry cannot submit a form', () => {
  for (const path of [
    '/connect',
    '/pair/',
    '/pair/supp',
    '/settings/recovery',
    '/settings',
    '/bookmarks',
    '/zen',
    '/history',
    '/passwords',
    '/devices',
    '/settings/collections/history',
  ]) {
    const policy = pagePolicy(path, 'test')
    expect(policy).toContain("form-action 'none'")
    expect(policy).not.toMatch(/bsky\.app|unsafe-inline|unsafe-eval/)
    const sources = policy.split('; ').filter((rule) => /data:|blob:/.test(rule))
    expect(sources).toEqual(
      ['/settings', '/bookmarks', '/zen'].includes(path) ? ["img-src 'self' data:"] : [],
    )
  }
  const picker = pagePolicy('/signin', 'test')
  expect(picker).toContain("connect-src 'self' https://public.api.bsky.app")
  expect(picker).toContain("img-src 'self' https://cdn.bsky.app")
  expect(pagePolicy('/signin/other', 'test')).not.toContain('bsky.app')
})

test('Overview and both libraries share one policy while device management allows native posts', () => {
  const overview = pagePolicy('/settings', 'test')
  for (const path of ['/Bookmarks/', '/zen', '/SETTINGS/'])
    expect(pagePolicy(path, 'test')).toBe(overview)
  for (const path of ['/settings/clients', '/settings/account'])
    expect(pagePolicy(path, 'test')).toContain("form-action 'self'")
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
