import assert from 'node:assert/strict'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'

const notice = 'Offline fixture laptop'

export async function seedPageNotice(db, sid) {
  await db.set(keys.settingsNotice(hash(sid)), { name: notice, disconnected: true }, 600)
}

// Run before the fixture's first dashboard GET, with TRUST_REAL_IP=1.
export async function testPageRequests(request, cookie) {
  const headers = { cookie, accept: 'text/html', 'x-real-ip': '192.0.2.2' }
  for (const method of ['POST', 'PUT', 'HEAD']) {
    const status = method === 'HEAD' ? [200, 204, 405] : [404, 405]
    const response = await request('/settings', status, { method, headers })
    assert.ok(!response.headers.has('set-cookie'), `${method} renewed the session`)
    await response.text()
  }
  const first = await (await request('/settings', 200, { headers })).text()
  const markup = first.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  assert.ok(markup.includes(notice), 'Missing dashboard notice after unsupported methods and HEAD')
  const next = await (await request('/settings', 200, { headers })).text()
  assert.ok(!next.includes(notice), 'Dashboard notice replayed')

  // Check the entire error response, including serialized hydration data.
  const marker = 'privateQuerySentinel42'
  for (const path of ['/not-a-page', '/settings/records', '/api/unknown']) {
    const response = await request(`${path}?state=${marker}&extra=${marker}`, 404, { headers })
    assert.ok(!(await response.text()).includes(marker), `Query reflected in 404 for ${path}`)
  }

  // Fill the same account budget through the cheaper API. Allow one 10s
  // window rollover between filling the bucket and checking the SSR route.
  const limited = { headers: { ...headers, 'x-real-ip': '192.0.2.1' } }
  for (let attempt = 0; attempt < 2; attempt++) {
    for (let i = 0; i < 100; i++) {
      const probe = await request('/api/signin', [200, 429], limited)
      await probe.text()
      if (probe.status === 429) break
    }
    const page = await request('/settings?ignored=1', [200, 429], limited)
    await page.text()
    if (page.status === 429) {
      await (await request('/settings?ignored=1', 200, { headers })).text()
      return
    }
  }
  assert.fail('Did not observe per-source SSR throttling')
}
