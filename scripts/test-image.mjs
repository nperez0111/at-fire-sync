import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const base = `http://127.0.0.1:${process.env.PORT}`
const signal = AbortSignal.timeout(15000)
async function get(path, status = 200) {
  const res = await fetch(base + path, { signal, redirect: 'manual' })
  assert.equal(res.status, status, path)
  return res
}

for (;;) {
  try {
    await get('/health')
    break
  } catch (error) {
    if (error.cause?.code !== 'ECONNREFUSED') throw error
    await delay(100)
  }
}

const discovery = await (await get('/.well-known/fxa-client-configuration')).json()
for (const key of [
  'auth_server_base_url',
  'oauth_server_base_url',
  'profile_server_base_url',
  'sync_tokenserver_base_url',
]) {
  assert.equal(discovery[key], process.env.ORIGIN, key)
}

const settings = await get('/settings')
assert.equal(settings.headers.get('cache-control'), 'no-store')
assert.match(settings.headers.get('content-security-policy'), /frame-ancestors 'none'/)
assert.match(settings.headers.get('server-timing'), /total;dur=/)
const css = (await settings.text()).match(/href="(\/static\/[a-f0-9]+\/site\.css)"/)?.[1]
assert.ok(css, 'missing versioned stylesheet')
const asset = await get(css)
assert.match(asset.headers.get('content-type'), /text\/css/)
assert.match(asset.headers.get('cache-control'), /immutable/)

for (const path of ['/v1/profile', '/v1/account/devices', '/1.5/123/storage/bookmarks/test%2Did']) {
  assert.equal(await (await get(path, 401)).text(), '0', path)
}
await get('/sync-status', 403)
await get('/not-an-endpoint', 404)
const cards = new Set()
for (const path of [
  '/',
  '/setup',
  '/setup/ios',
  '/setup/android',
  '/privacy',
  '/signin',
  '/connect',
  '/pair',
  '/settings',
  '/settings/clients',
  '/settings/recovery',
  '/reset',
  '/settings/delete',
]) {
  const page = await (await get(path)).text()
  const src = page.match(/property="og:image" content="([^"]+)"/)?.[1]
  assert.ok(src, `No preview for ${path}`)
  const url = new URL(src)
  assert.equal(url.origin, process.env.ORIGIN)
  assert.ok(!cards.has(src), `Duplicate preview for ${path}`)
  cards.add(src)
  const png = await get(url.pathname)
  assert.match(png.headers.get('content-type'), /image\/png/)
  const bytes = Buffer.from(await png.arrayBuffer())
  assert.equal(bytes.readUInt32BE(16), 1200, src)
  assert.equal(bytes.readUInt32BE(20), 630, src)
}
console.log('Production routing, assets and authentication smoke checks passed.')
