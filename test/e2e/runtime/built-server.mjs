// Run with Node 26 after pnpm build. Only seed a disposable, offline browser
// session; all requests go through the production server in a separate process.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hash, random } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { seedPageNotice, testPageRequests } from './page-requests.mjs'
import 'tsx/esm'

const host = '127.0.0.1'
const socket = createServer().listen(0, host)
await once(socket, 'listening')
const port = String(socket.address().port)
socket.close()
await once(socket, 'close')

const origin = 'https://sync.example.org'
const did = 'did:example:offline'
const handle = '@offline.example.org'
const deviceMarker = 'OrionLaptop42'
const deviceName = `${deviceMarker} <em>desktop</em> & work`
const sid = random()
const cookie = `__Host-session=${sid}`
const otherDid = 'did:example:second'
const otherHandle = '@second.example.org'
const otherCookie = random()
const dir = await mkdtemp(join(tmpdir(), 'sync-built-'))
const env = {
  NODE_ENV: 'production',
  HOST: host,
  PORT: port,
  ORIGIN: origin,
  TRUST_REAL_IP: '1',
  DB: join(dir, 'fixture.sqlite'),
  DB_ENCRYPTION_KEY: random(),
  SQLITE_TMPDIR: dir,
  TMPDIR: dir,
}
Object.assign(process.env, env)
delete process.env.DATABASE_URL
try {
  // Initialize the signing key before any fixture rows exist.
  const { createService } = await import('../../../src/app/service.ts')
  const { createLink } = await import('../../../src/firefox/link.ts')
  const { db } = await createService({ maintenance: false })
  const proof = hash(random())
  let link
  try {
    await db.set(keys.browser(hash(sid)), did, 600)
    await db.set(keys.display(did), handle, 600)
    await db.set(keys.browser(hash(otherCookie)), otherDid, 600)
    await db.set(keys.display(otherDid), otherHandle, 600)
    link = await createLink(db, did, origin, '1700000000000-abcdefghijklmnopqrstuv', proof)
    await db.set(keys.syncStatus(did), {
      lastSuccess: 1700000000,
      lastFailure: 1700000060,
      error: 'format',
    })
    await db.set(
      keys.devices(did),
      {
        [random().slice(0, 32)]: { type: 'desktop', name: deviceName },
      },
      600,
    )
    await seedPageNotice(db, sid)
  } finally {
    await db.close()
  }
  const server = spawn(process.execPath, ['.output/server/index.mjs'], { env, stdio: 'inherit' })
  const exit = once(server, 'exit')
  try {
    const { request, page, signedOut } = await import('./http-smoke.mjs')
    await testPageRequests(request, cookie)
    for (const path of [
      '/settings',
      '/settings/clients',
      '/settings/recovery',
      '/reset',
      '/settings/delete',
      '/pair',
      '/connect',
      '/bookmarks',
    ]) {
      const { body, html, headers } = await page(path, { headers: { cookie, accept: 'text/html' } })
      assert.ok(
        ![sid, proof, link.secret, link.proof].some((value) => html.includes(value)),
        `Private material exposed on ${path}`,
      )
      if (path === '/settings' || path === '/settings/clients') {
        assert.ok(body.includes(handle), 'Missing signed-in account')
        assert.ok(
          body.includes(`${deviceMarker} &lt;em&gt;desktop&lt;/em&gt; &amp; work`) &&
            !html.includes('<em>desktop</em>'),
          'Device name must be displayed as plain text',
        )
        const guidance = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
        assert.ok(
          /format/i.test(guidance) && /recover\w* (?:your |the )?Space/i.test(guidance),
          'Unreadable snapshot should direct the user to Space recovery',
        )
        assert.ok(
          /(?:don['’]t|do not|avoid) reset/i.test(guidance) && !/Sync Now/i.test(guidance),
          'Unreadable snapshot should warn against reset and suppress Sync Now',
        )
      }
      if (path === '/settings/recovery') {
        assert.ok(
          /type="password"/.test(body) && /type="file"/.test(body),
          'Missing recovery key entry or file picker',
        )
        assert.ok(/passkey/i.test(body) && /recovery key/i.test(body), 'Missing recovery guidance')
      }
      if (path === '/reset' || path === '/settings/delete') {
        assert.ok(
          body.includes(did) &&
            body.includes(`action="${path}/login"`) &&
            !body.includes(`action="${path}"`),
          `Missing account identity or reauthentication on ${path}`,
        )
        const csrf = body.match(/<input\b[^>]*name="csrf"[^>]*>/)?.[0]
        assert.ok(csrf && /value="[^"]+"/.test(csrf), `Missing CSRF protection on ${path}`)
        if (path === '/reset')
          assert.ok(body.includes('href="/settings/recovery"'), 'Missing alternative to reset')
        else {
          const erase = body.match(/<input\b[^>]*name="space"[^>]*>/)?.[0]
          assert.ok(
            erase && erase.includes('type="checkbox"') && !/\schecked\b/.test(erase),
            'Erasing the Space must be opt-in',
          )
        }
      }
      const renewed = headers.getSetCookie().find((value) => value.startsWith(cookie + ';'))
      assert.ok(
        renewed &&
          /Max-Age=31536000/i.test(renewed) &&
          /HttpOnly/i.test(renewed) &&
          /Secure/i.test(renewed),
        `Session renewal missing on ${path}`,
      )
    }
    // Alternate callers on the exact same URL. Private data must not be
    // reused, even in serialized hydration state or on a subsequent redirect.
    for (const [session, expected, excluded, excludedDid] of [
      [`__Host-session=${otherCookie}`, otherHandle, handle, did],
      [cookie, handle, otherHandle, otherDid],
    ]) {
      const { html, body } = await page('/settings', {
        headers: { cookie: session, accept: 'text/html' },
      })
      assert.ok(
        body.includes(expected) &&
          !html.includes(excluded) &&
          !html.includes(excludedDid) &&
          html.includes(deviceMarker) === (session === cookie),
        'Personalized dashboard leaked across sessions',
      )
    }
    const anonymous = await request('/settings', [302, 303], { headers: { accept: 'text/html' } })
    const redirect = await anonymous.text()
    assert.ok(
      ![handle, did, deviceMarker, otherHandle, otherDid].some((value) => redirect.includes(value)),
      'Private data in signed-out response',
    )
    const logout = await request('/settings/logout', 303, {
      method: 'POST',
      headers: { origin, cookie },
    })
    assert.ok(
      logout.headers.getSetCookie().some((value) => /^__Host-session=;.*Max-Age=0/i.test(value)),
      'Missing cookie deletion',
    )
    await signedOut('/settings', cookie)
    console.log('Authenticated SSR, session renewal and logout passed.')
  } finally {
    server.kill()
    await exit
  }
  await import('./missing-origin.mjs')
} finally {
  await rm(dir, { recursive: true, force: true })
}
