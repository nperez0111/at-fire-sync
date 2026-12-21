// Runs over stdin inside the final image. Only use Node and public HTTP.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'

const origin = process.env.ORIGIN
const base = `http://127.0.0.1:${process.env.PORT}`
const signal = AbortSignal.timeout(30000)
async function request(path, status = 200, options = {}) {
  const res = await fetch(base + path, { signal, redirect: 'manual', ...options })
  assert.ok(
    (Array.isArray(status) ? status : [status]).includes(res.status),
    `${path.split('?')[0]}: ${res.status}, expected ${status}`,
  )
  return res
}

for (;;) {
  try {
    assert.deepEqual(await (await request('/health')).json(), { ok: true })
    break
  } catch (error) {
    if (error.cause?.code !== 'ECONNREFUSED') throw error
    await delay(100)
  }
}

const discovery = await (await request('/.well-known/fxa-client-configuration')).json()
for (const key of [
  'auth_server_base_url',
  'oauth_server_base_url',
  'profile_server_base_url',
  'sync_tokenserver_base_url',
])
  assert.equal(discovery[key], origin, key)
const oidc = await (await request('/.well-known/openid-configuration')).json()
assert.equal(oidc.issuer, origin)
assert.equal(oidc.authorization_endpoint, origin + '/authorization')
assert.equal(oidc.token_endpoint, origin + '/v1/oauth/token')
assert.deepEqual(await (await request('/v1/account/status?uid=unknown')).json(), { exists: false })
const configuration = await request('/1.5/123/info/configuration')
assert.ok((await configuration.json()).max_post_records > 0)
assert.match(configuration.headers.get('server-timing'), /total;dur=/)

for (const [path, status, method = 'GET'] of [
  ['/v1/profile', 401],
  ['/v1/session/status', 401],
  ['/v1/account/devices', 401],
  ['/1.0/sync/1.5', 401],
  ['/1.5/123/storage/bookmarks/test%2Did', 401],
  ['/1.5/123/storage/bookmarks', 401, 'POST'],
  ['/sync-status', 403],
  ['/api/bookmarks/space-trust', 403, 'POST'],
  ['/api/bookmarks/storage/bookmarks', 403, 'POST'],
  ['/api/inspector/storage/history', 403],
  ['/api/inspector/storage/history', 403, 'POST'],
  ['/login', 403, 'POST'],
  ['/authorization?client_id=1b1a3e44c54fbb58', 400],
]) {
  const res = await request(path, status, { method })
  assert.match(res.headers.get('content-type'), /application\/json/, path)
  assert.ok(!res.headers.has('X-AT-Sync-Error'), path)
  assert.equal(await res.text(), '0', path)
}

// Only a same-origin trust POST reaches the session check. A missing
// origin above must remain a generic denial, not a signal to discard access.
for (const [path, method] of [
  ['/api/bookmarks/session', 'GET'],
  ['/api/bookmarks/space-trust', 'POST'],
]) {
  const res = await request(path, 403, { method, headers: { origin } })
  assert.match(res.headers.get('content-type'), /application\/json/, path)
  assert.equal(res.headers.get('X-AT-Sync-Error'), 'stale_session', path)
  assert.deepEqual(await res.json(), { code: 'stale_session' }, path)
}

const browser = { headers: { accept: 'text/html' } }
const workspace = [
  '/settings',
  '/settings/account',
  '/settings/collections/history',
  '/zen',
  '/bookmarks',
]
for (const path of [
  '/not-an-endpoint',
  '/v1/unknown',
  '/settings/records',
  '/records/direct',
  '/settings/records/session',
  '/settings/records/storage/passwords',
  '/settings/collections/history/extra',
  '/settings/collections/invalid%20name',
  '/api/bookmarks/storage/passwords',
]) {
  await request(path, 404, browser)
}

for (const [path, target] of [
  ['/?context=oauth_webchannel_v1&client_id=5882386c6d801776&service=sync', '/connect'],
  ['/connect_another_device', '/pair'],
  ['/signup', '/signin'],
  ['/oauth', '/signin'],
  ['/authorization', '/signin'],
]) {
  const res = await request(path, 303, browser)
  assert.equal(res.headers.get('location'), target, path)
}

// An invalid handle exercises the picker cookie and retry redirect offline.
const retry = await request('/login', 303, {
  method: 'POST',
  headers: { origin, accept: 'text/html' },
  body: new URLSearchParams({ handle: 'invalid', return: '/bookmarks' }),
})
const cookie = retry.headers.get('set-cookie') || ''
for (const attribute of [
  /^__Host-picker=.+?;/,
  /Path=\/(?:;|$)/i,
  /Secure/i,
  /HttpOnly/i,
  /SameSite=Lax/i,
  /Max-Age=600/i,
])
  assert.ok(attribute.test(cookie), `Missing picker cookie property ${attribute}`)
const location = retry.headers.get('location')
assert.ok(/^\/signin\?picker=[\w-]+$/.test(location), 'Missing picker redirect')
const selector = new URL(location, origin).searchParams.get('picker')
await request('/login', 403, {
  method: 'POST',
  headers: { origin },
  body: new URLSearchParams({ picker: selector, handle: 'invalid' }),
})

async function signedOut(path, query = '') {
  const cookie = '__Host-session=expired'
  const res = await request(path + query, [302, 303], { headers: { ...browser.headers, cookie } })
  assert.match(res.headers.get('cache-control'), /no-store/, path)
  assert.ok(!res.headers.has('set-cookie'), `Renewed expired session on ${path}`)
  const redirect = new URL(res.headers.get('location'), origin)
  assert.equal(redirect.origin, origin)
  assert.equal(redirect.pathname, '/signin', path)
  const target = ['/reset', '/settings/delete'].includes(path) ? '/settings' : path
  assert.equal(redirect.searchParams.get('returnTo'), target, path)
  await res.body?.cancel()
}
for (const path of [
  '/connect',
  '/pair',
  ...workspace,
  '/settings/clients',
  '/settings/recovery',
  '/reset',
  '/settings/delete',
])
  await signedOut(path)

for (const path of workspace) {
  if (path !== '/bookmarks') await signedOut(path, '?demo')
}

console.log('Production routing and authentication passed.')

// Compare cold loads using the external scripts and module preloads in SSR
// HTML. Exclude speculative prefetches and scripts loaded after interaction.
const sizes = new Map()
for (const path of ['/', '/setup', '/privacy', '/signin', '/bookmarks?demo']) {
  const response = await request(path, 200, browser)
  const html = await response.text()
  const head = html.split('</head>')[0]
  const lock = head.indexOf('<meta name="darkreader-lock" content="true">')
  assert.ok(
    lock >= 0 && lock < head.indexOf('<script'),
    `Missing early Dark Reader lock for ${path}`,
  )
  const fontHints = [...html.matchAll(/<link\b[^>]*href="\/allo-latin\.woff2"[^>]*>/gi)]
  assert.equal(fontHints.length, path === '/' ? 1 : 0, `Unexpected Allo preload count for ${path}`)
  if (path === '/') {
    const [tag] = fontHints[0]
    assert.match(tag, /rel="preload"/)
    assert.match(tag, /as="font"/)
    assert.match(tag, /crossorigin="anonymous"/)
  }
  const policy = response.headers.get('content-security-policy')
  const nonce = policy?.match(/script-src 'self' 'nonce-([^']+)'(?:;|$)/)?.[1]
  assert.ok(nonce, `Missing strict script policy for ${path}`)
  assert.ok(html.includes('window.__NUXT__.config='), `Missing runtime config for ${path}`)
  let hasEntry = false
  const scripts = new Set()
  for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    if (tag.startsWith('<script')) {
      assert.ok(tag.includes(` nonce="${nonce}"`), `Script nonce mismatch for ${path}`)
      if (tag.includes(' type="module"') && tag.includes(' src="/_nuxt/')) hasEntry = true
    }
    if (tag.startsWith('<link') && !tag.includes('rel="modulepreload"')) continue
    const src = tag.match(/\s(?:src|href)="(\/_nuxt\/[^"]+\.js)"/)?.[1]
    if (src) scripts.add(src)
  }
  assert.ok(hasEntry && scripts.size, `No initial JavaScript entry found for ${path}`)
  let bytes = 0
  for (const src of scripts) {
    if (!sizes.has(src)) {
      const code = await (await request(src)).arrayBuffer()
      sizes.set(src, gzipSync(new Uint8Array(code)).length)
    }
    bytes += sizes.get(src)
  }
  console.log(`${path}: ${(bytes / 1024).toFixed(1)} KiB gzip initial JS (${scripts.size} files)`)
}
