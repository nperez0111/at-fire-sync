// This isolated fixture substitutes AT sign-in, the PDS and the authenticator. It never
// starts in the deployed service. The listener is loopback-only.
import { createServer } from 'node:https'
import { readFileSync, writeFileSync } from 'node:fs'
import { did, installation } from './desktop-space.ts'
import { remote } from '../src/space/remote.ts'
import { hash } from '../src/core/crypto.ts'
import { html } from '../src/http/render.ts'
import { login } from '../src/ui/site.tsx'
import { open } from '../src/space/publish.ts'
import type { Link } from '../src/firefox/link.ts'

const tls = { key: readFileSync('/tmp/key.pem'), cert: readFileSync('/tmp/cert.pem') }
const host = process.argv[2]
if (host !== '127.0.0.1' && host !== '127.0.0.2') throw new Error('Expected a loopback host')
const port = 8443
const origin = `https://${host}:${port}`
const file = process.argv[3]
const { app, db, cookie, records, oauth } = await installation(
  origin,
  readFileSync(file, 'utf8'),
  (data) => writeFileSync(file, data),
  // OAuth metadata requires a DNS name; only the browser uses the loopback IP.
  `https://sync-${host.at(-1)}.example.org`,
)
const { keys } = await (await app.request('/jwks.json')).json()
const [{ x, y }] = keys
if (!x || !y) throw new Error('Missing public signing key')
const signingFingerprint = hash(JSON.stringify([x, y]))
async function encryptedCollections(link: Link, bookmark: string | null) {
  if (!records.has('generation')) return false
  const { state } = await open(await remote(oauth, did), did, link.kid, link.generation)
  if (bookmark && !state.collections[':bookmarks']?.items[':' + bookmark]) return false
  const data = JSON.stringify(state)
  for (const marker of [
    'AT Firefox integration bookmark',
    'example.org/at-fire-sync-test',
    'at-fire-sync-history',
    'at-fire-sync-login',
    'at-fire-sync-password',
    'at-fire-sync-tab',
    'at-fire-sync-after-recovery',
    'at-fire-sync-manager',
    'Manager folder',
    'Created in manager',
    'Renamed in Firefox',
  ]) {
    if (data.includes(marker)) throw new Error(`Plaintext in Space: ${marker}`)
  }
  return ['bookmarks', 'history', 'passwords', 'tabs'].every((name) => {
    const items = Object.values(state.collections[':' + name]?.items ?? {})
    return (
      items.length > 0 &&
      items.every((item) => {
        const { ciphertext, IV, hmac } = JSON.parse(item.payload)
        return ciphertext && IV && hmac
      })
    )
  })
}
if (host === '127.0.0.1') {
  const phone = hash('test-grant').slice(0, 32)
  await db.set('display:' + did, '@' + 'alice'.repeat(10) + '.example.org')
  await db.set('devices:' + did, {
    [phone]: { name: 'iPhone'.repeat(10), type: 'mobile', lastAccessTime: Date.now() },
  })
  await db.set('mobile-refresh:test-grant', { did })
}
{
  let expiredRename = true
  let holdReceipt = false
  let releaseReceipt: (() => void) | undefined
  createServer(tls, async (req, res) => {
    const url = new URL(req.url!, origin)
    if (url.pathname === '/') url.pathname = '/connect'
    const route = req.method + ' ' + url.pathname
    // Delay the write receipt, whether or not the client cached the affected rows.
    if (route === 'POST /test-bookmarks/hold') {
      holdReceipt = true
      return res.end('armed')
    }
    if (route === 'POST /test-bookmarks/status') {
      return res.end(releaseReceipt ? 'waiting' : 'idle')
    }
    if (route === 'POST /test-bookmarks/release') {
      holdReceipt = false
      releaseReceipt?.()
      releaseReceipt = undefined
      return res.end('released')
    }
    if (route === 'GET /at-fire-sync-tab') return html(res, '<title>at-fire-sync-tab</title>')
    if (route === 'GET /test-encryption') {
      const link: Link = await db.get('link:' + did)
      res.setHeader('content-type', 'application/json')
      return res.end(
        JSON.stringify(await encryptedCollections(link, url.searchParams.get('bookmark'))),
      )
    }
    if (route === 'GET /narrow') {
      res.setHeader('content-type', 'text/html')
      return res.end('<iframe width="360" height="740" src="/settings/clients"></iframe>')
    }
    if (route === 'GET /test-picker') {
      return html(
        res,
        '<script src="/mock-search.js"></script>' + login('/settings/clients'),
        'picker',
      )
    }
    if (route === 'GET /mock-search.js') {
      res.setHeader('content-type', 'text/javascript')
      return res.end(`
        let attempts = 0
        window.fetch = async (input) => {
          const url = new URL(input)
          if (url.origin !== 'https://public.api.bsky.app' ||
              url.pathname !== '/xrpc/app.bsky.actor.searchActorsTypeahead' ||
              url.searchParams.get('q') !== 'alice')
            return new Response(null, {status:503})
          if (!attempts++) return new Response(null, {status:503})
          return Response.json({actors:[{handle:"alice.example.org",did:"${did}"}]})
        }
        document.addEventListener('submit', event => {
          event.preventDefault()
          document.body.dataset.submission = JSON.stringify(Object.fromEntries(new FormData(event.target)))
        })
      `)
    }
    if (
      /^\/assets\/[\w-]+\.js$/.test(url.pathname) ||
      [
        '/dashboard.css',
        '/bookmarks.js',
        '/records.js',
        '/verify.js',
        '/theme.js',
        '/appearance.js',
        '/devices.js',
        '/signin.js',
        '/typeahead.js',
        '/typeahead.css',
        '/setup.js',
        '/site.css',
        '/allo-latin.woff2',
        '/setup.css',
        '/mark.svg',
        '/flight.svg',
      ].includes(url.pathname)
    ) {
      res.setHeader(
        'content-type',
        url.pathname.endsWith('.js')
          ? 'text/javascript'
          : url.pathname.endsWith('.css')
            ? 'text/css'
            : url.pathname.endsWith('.svg')
              ? 'image/svg+xml'
              : 'font/woff2',
      )
      if (
        host === '127.0.0.1' &&
        ['/signin.js', '/verify.js', '/bookmarks.js', '/records.js'].includes(url.pathname)
      ) {
        // Simulate two PRF credentials. Prefer the newest one on the second profile.
        res.write(`
          PublicKeyCredential.getClientCapabilities = async () => ({'extension:prf':true});
          navigator.credentials.create = async ({publicKey}) => ({
            rawId: new Uint8Array([1 + publicKey.excludeCredentials.length]).buffer,
            getClientExtensionResults: () => ({})
          });
          navigator.credentials.get = async ({publicKey}) => {
            const id = btoa(String.fromCharCode(...publicKey.allowCredentials.at(-1).id)).replace(/=/g,'');
            const prf = publicKey.extensions.prf;
            const input = prf.eval || prf.evalByCredential[id];
            document.body.dataset.credential = id;
            return {id, getClientExtensionResults: () => document.body.dataset.noPrf ? {} : ({prf:{results:{first:input.first.slice().buffer}}})};
          };
        `)
      }
      return res.end(readFileSync('.output/public' + url.pathname))
    }
    const chunks = []
    for await (const part of req) chunks.push(part)
    const expire = route === 'POST /settings/rename' && expiredRename
    if (expire) expiredRename = false
    const response = await app.request(url.href, {
      method: req.method,
      headers: {
        ...Object.fromEntries(
          Object.entries(req.headers).map(([name, value]) => [name, String(value)]),
        ),
        cookie: expire ? '' : cookie,
      },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    })
    // The test-only narrow screen embeds the settings UI in a same-origin frame.
    if (url.pathname === '/settings/clients') {
      response.headers.delete('x-frame-options')
      response.headers.delete('content-security-policy')
    }
    if (holdReceipt && route === 'POST /settings/records/storage/bookmarks') {
      holdReceipt = false
      await new Promise<void>((resolve) => {
        releaseReceipt = resolve
      })
    }
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
    if (res.statusCode >= 400) console.error(route, res.statusCode)
  }).listen(port, host, () => console.log('ready', signingFingerprint))
}
