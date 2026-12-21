import { H3 } from 'h3'
import { expect, test } from 'vitest'
import { source } from './admission.ts'
import { loadPage } from './page-data.ts'

test('SSR keeps the connection address and sends only the cookie for the selected API', async () => {
  const app = new H3()
  app.get('/api/**', (event) => {
    event.res.headers.append('set-cookie', '__Host-session=new; Path=/; Secure; HttpOnly')
    event.res.headers.append('set-cookie', 'other=ignored')
    return { source: source(event), headers: Object.fromEntries(event.req.headers) }
  })
  app.get('/**', async (event) => {
    await loadPage(event, '/api' + event.url.pathname)
    return event.context.pageData
  })
  for (const [page, cookie] of [
    ['/settings', '__Host-session=fixture'],
    ['/settings/account', '__Host-session=fixture'],
    ['/settings/clients', '__Host-session=fixture'],
    ['/signin', '__Host-picker=selector'],
  ]) {
    const request = Object.assign(
      new Request('https://sync.example.org' + page, {
        headers: {
          cookie: '__Host-flow=ignored; __Host-session=fixture; __Host-picker=selector',
          authorization: 'ignored',
          'x-forwarded-for': '192.0.2.3',
          'x-real-ip': 'invalid',
        },
      }),
      { context: { clientAddress: '192.0.2.1' } },
    )
    const response = await app.fetch(request)
    expect(await response.json()).toEqual({
      path: '/api' + page,
      status: 200,
      data: {
        source: '192.0.2.1',
        headers: page.startsWith('/settings') ? { cookie, 'x-defer-summary': '1' } : { cookie },
      },
    })
    expect(response.headers.getSetCookie()).toEqual([
      '__Host-session=new; Path=/; Secure; HttpOnly',
    ])
  }
})

test('SSR redirects use local document URLs and preserve renewal', async () => {
  const app = new H3()
  let redirect = '/signin?returnTo=/settings'
  app.get('/api/settings', (event) => {
    event.res.headers.append('set-cookie', '__Host-session=new; Path=/; Secure; HttpOnly')
    return { redirect }
  })
  app.get('/settings', (event) => loadPage(event, '/api/settings'))
  const response = await app.request('/settings')
  expect(response.status).toBe(303)
  expect(response.headers.get('location')).toBe(redirect)
  expect(response.headers.getSetCookie()).toHaveLength(1)
  for (redirect of ['//example.org', '/\\example.org', 'https://example.org']) {
    const rejected = await app.request('/settings')
    expect(rejected.status).toBe(502)
    expect(rejected.headers.has('location')).toBe(false)
  }
})
