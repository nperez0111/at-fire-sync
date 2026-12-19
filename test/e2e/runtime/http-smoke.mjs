// Also runs over stdin inside the final image. Only use Node and public HTTP.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const origin = process.env.ORIGIN
const base = `http://127.0.0.1:${process.env.PORT}`
const signal = AbortSignal.timeout(30000)
export async function request(path, status = 200, options = {}) {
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
  ['/api/bookmarks/session', 403],
  ['/api/bookmarks/storage/bookmarks', 403, 'POST'],
  ['/login', 403, 'POST'],
  ['/authorization?client_id=1b1a3e44c54fbb58', 400],
]) {
  const res = await request(path, status, { method })
  assert.match(res.headers.get('content-type'), /application\/json/, path)
  assert.equal(await res.text(), '0', path)
}

const browser = { headers: { accept: 'text/html' } }
for (const path of [
  '/not-an-endpoint',
  '/v1/unknown',
  '/settings/records',
  '/records/direct',
  '/settings/records/session',
  '/settings/records/storage/passwords',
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
const withCookie = { headers: { ...browser.headers, cookie: cookie.split(';')[0] } }
const selector = new URL(location, origin).searchParams.get('picker')
await request('/login', 403, {
  method: 'POST',
  headers: { origin },
  body: new URLSearchParams({ picker: selector, handle: 'invalid' }),
})

export async function signedOut(path, cookie = '__Host-session=expired') {
  const res = await request(path, [302, 303], { headers: { ...browser.headers, cookie } })
  assert.match(res.headers.get('cache-control'), /no-store/, path)
  assert.ok(!res.headers.has('set-cookie'), `Renewed expired session on ${path}`)
  const redirect = new URL(res.headers.get('location'), origin)
  assert.equal(redirect.origin, origin)
  assert.equal(redirect.pathname, '/signin', path)
  const target = ['/reset', '/settings/delete'].includes(path) ? '/settings' : path
  assert.equal(redirect.searchParams.get('returnTo'), target, path)
}
for (const path of [
  '/connect',
  '/pair',
  '/bookmarks',
  '/settings',
  '/settings/clients',
  '/settings/recovery',
  '/reset',
  '/settings/delete',
])
  await signedOut(path)

const assets = new Map()
const nonces = new Set()
const cards = new Map()
function attr(tag, name) {
  return tag.match(new RegExp(`\\s${name}=["']([^"']+)["']`, 'i'))?.[1]
}
async function asset(src, type) {
  const url = new URL(src, origin)
  assert.equal(url.origin, origin)
  const path = url.pathname + url.search
  if (!assets.has(path)) {
    const res = await request(path)
    const bytes = Buffer.from(await res.arrayBuffer())
    assert.ok(bytes.length, path)
    assets.set(path, { bytes, headers: res.headers })
  }
  const cached = assets.get(path)
  assert.match(cached.headers.get('content-type'), type, path)
  return cached
}

export async function page(path, options = browser, status = 200) {
  const res = await request(path, status, options)
  assert.match(res.headers.get('content-type'), /text\/html/)
  assert.match(res.headers.get('cache-control'), /no-store/)
  const policy = res.headers.get('content-security-policy')
  assert.match(policy, /frame-ancestors 'none'/)
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/)
  const pathname = path.split('?')[0]
  if (pathname === '/signin') {
    assert.match(policy, /connect-src [^;]*https:\/\/public\.api\.bsky\.app/)
    assert.match(policy, /img-src [^;]*https:\/\/cdn\.bsky\.app/)
  } else assert.doesNotMatch(policy, /bsky\.app/)
  if (['/bookmarks', '/connect', '/pair', '/pair/supp', '/settings/recovery'].includes(pathname))
    assert.match(policy, /form-action 'none'/)
  const html = await res.text()
  let bootstrap = false
  let stylesheet = false
  for (const [, tag, kind, body] of html.matchAll(/(<(script|style)\b[^>]*>)([\s\S]*?)<\/\2>/gi)) {
    const src = attr(tag, 'src')
    if (kind === 'script' && src) {
      await asset(src, /javascript/)
      if (attr(tag, 'type') === 'module' && new URL(src, origin).pathname !== '/theme.js')
        bootstrap = true
    } else if (body.trim() && !attr(tag, 'type')?.includes('json')) {
      const nonce = attr(tag, 'nonce')
      assert.ok(
        nonce &&
          policy
            .split(';')
            .some(
              (rule) => rule.trim().startsWith(`${kind}-src `) && rule.includes(`'nonce-${nonce}'`),
            ),
        `Blocked inline ${kind} on ${pathname}`,
      )
    }
  }
  assert.ok(bootstrap, `No client module bootstrap on ${pathname}`)
  const nonce = policy.match(/'nonce-([^']+)'/)?.[1]
  if (nonce) {
    assert.ok(!nonces.has(nonce), 'Reused CSP nonce')
    nonces.add(nonce)
  }
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = attr(tag, 'rel')
    if (rel === 'stylesheet') {
      const href = attr(tag, 'href')
      const { headers } = await asset(href, /text\/css/)
      assert.match(headers.get('cache-control'), /\bimmutable\b/i, href)
      if (!/\sdisabled\b/i.test(tag)) stylesheet = true
    }
    if (rel === 'modulepreload') await asset(attr(tag, 'href'), /javascript/)
    if (rel === 'preload' && attr(tag, 'as') === 'font') await asset(attr(tag, 'href'), /font/)
  }
  assert.ok(stylesheet, `No active stylesheet on ${pathname}`)
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = attr(tag, 'src')
    if (src && !src.startsWith('data:')) await asset(src, /image\//)
  }
  const meta = html.match(/<meta\b[^>]*property=["']og:image["'][^>]*>/i)
  const src = meta && attr(meta[0], 'content')
  assert.ok(src && new URL(src).origin === origin, `Missing public preview for ${pathname}`)
  // Both ends of the QR flow share one public preview.
  const preview = pathname === '/pair/supp' ? '/pair' : pathname
  assert.ok(!cards.has(src) || cards.get(src) === preview, `Duplicate preview for ${pathname}`)
  cards.set(src, preview)
  if (['/setup', '/pair/supp'].includes(pathname)) {
    const canonical = html.match(/<link\b[^>]*rel=["']canonical["'][^>]*>/i)
    assert.equal(canonical && attr(canonical[0], 'href'), origin + preview, pathname)
    const url = html.match(/<meta\b[^>]*property=["']og:url["'][^>]*>/i)
    assert.equal(url && attr(url[0], 'content'), origin + preview, pathname)
  }
  if (['/signin', '/pair/supp', '/settings'].includes(pathname)) {
    const robots = html.match(/<meta\b[^>]*name=["']robots["'][^>]*>/i)
    assert.match((robots && attr(robots[0], 'content')) || '', /\bnoindex\b/i, pathname)
  }
  const { bytes: png } = await asset(src, /image\/png/)
  assert.ok(png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630, pathname)
  const body = html.split(/<body\b[^>]*>/i)[1]?.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  assert.ok(body?.replace(/<[^>]+>/g, '').trim(), `Empty SSR body on ${pathname}`)
  assert.ok(!body.includes('href="/settings/records'), `Explorer link on ${pathname}`)
  assert.equal(/action="\/login"/.test(body), pathname === '/signin', pathname)
  return { html, body, headers: res.headers }
}

// A referrer or Firefox can supply arbitrary query parameters. Check the
// entire document, including hydration data and head metadata.
async function publicPage(path) {
  const sentinel = 'privateQuerySentinel42'
  const { html, body } = await page(`${path}?state=${sentinel}&code=${sentinel}&email=${sentinel}`)
  assert.ok(!html.includes(sentinel), `Query reflected in HTML or hydration data on ${path}`)
  return body
}

const home = await publicPage('/')
assert.match(home, /<h1\b[^>]*>[\s\S]*?Firefox[\s\S]*?<\/h1>/i)
assert.match(home, /<summary\b[^>]*>[^<]*Mozilla account[^<]*<\/summary>/i)
assert.ok(home.includes('href="/setup"'), 'Missing link to setup')
for (const [path, setting] of [
  ['/setup', 'identity.fxaccounts.autoconfig.uri'],
  ['/setup/ios', 'Advanced Sync Settings'],
  ['/setup/android', 'Sync Debug'],
]) {
  const guide = await publicPage(path)
  assert.ok(
    guide.includes(origin) && guide.includes(setting),
    `Missing server address or Firefox setting on ${path}`,
  )
}
await publicPage('/privacy')
const phone = await publicPage('/pair/supp')
assert.match(phone, /scanned the QR code on your own computer/i)
await page('/signin')
const { body: form } = await page(location, withCookie, 400)
const inputs = [...form.matchAll(/<input\b[^>]*>/gi)].map(([tag]) => [
  attr(tag, 'name'),
  attr(tag, 'value'),
])
const fields = Object.fromEntries(inputs)
assert.ok(
  fields.picker === selector && fields.return === '/bookmarks',
  'SSR lost the sign-in retry or destination',
)
await page('/bookmarks?demo')
console.log(`Production routing, SSR, CSP, authentication and ${assets.size} assets passed.`)
