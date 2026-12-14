// This isolated fixture substitutes AT sign-in, the PDS and the authenticator. It never
// starts in the deployed service. The listener is loopback-only.
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'
import { browserCookie, testApp } from './app.ts'
import { Failure } from '../src/core/validation.ts'
import { hash } from '../src/core/crypto.ts'
import { html } from '../src/http/render.ts'
import { Store } from '../src/core/store.ts'
import { login } from '../src/ui/site.tsx'
import { open } from '../src/space/publish.ts'
import type { Link } from '../src/firefox/link.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const tls = { key: readFileSync('/tmp/key.pem'), cert: readFileSync('/tmp/cert.pem') }
const records = new Map()
async function encryptedCollections(kid: string) {
  if (!records.has('generation')) return false
  const { state } = await open(await repository(), did, kid)
  const data = JSON.stringify(state)
  for (const marker of [
    'AT Firefox integration bookmark',
    'example.org/at-firefox-test',
    'at-firefox-history',
    'at-firefox-login',
    'at-firefox-password',
    'at-firefox-tab',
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
const repository = async () => async (op: string, args: any) => {
  if (op === 'getSpace')
    return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
  if (op === 'getRecord') return records.get(args.rkey) ?? null
  if (op === 'listRecords') return { records: [...records.keys()].slice(0, args.limit) }
  if (op !== 'applyWrites') throw new Error(op)
  for (const w of args.writes)
    if (w.$type.endsWith('#create') && records.has(w.rkey)) throw new Failure(503)
  for (const w of args.writes)
    if (w.value) records.set(w.rkey, { value: w.value })
    else records.delete(w.rkey)
}
{
  const port = 8443
  const db = new Store(':memory:')
  const cookie = browserCookie(db, did)
  const phone = hash('test-grant').slice(0, 32)
  db.set('display:' + did, '@' + 'alice'.repeat(10) + '.example.org')
  db.set('devices:' + did, {
    [phone]: { name: 'iPhone'.repeat(10), type: 'mobile', lastAccessTime: Date.now() },
  })
  db.set('ios-refresh:test-grant', { did })
  const origin = `https://127.0.0.1:${port}`
  const app = testApp(db, origin, { getRemote: repository })
  let expiredRename = true
  createServer(tls, async (req, res) => {
    const url = new URL(req.url!, origin)
    if (url.pathname === '/') url.pathname = '/connect'
    const route = req.method + ' ' + url.pathname
    if (route === 'GET /at-firefox-tab') return html(res, '<title>at-firefox-tab</title>')
    if (route === 'GET /test-encryption') {
      const link: Link = db.get('link:' + did)
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify(await encryptedCollections(link.kid)))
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
          if (url.origin !== 'https://typeahead.waow.tech' || url.searchParams.get('q') !== 'alice')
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
        '/verify.js',
        '/theme.js',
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
      if (url.pathname === '/signin.js' || url.pathname === '/verify.js') {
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
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
    if (res.statusCode >= 400) console.error(route, res.statusCode)
  }).listen(port, '127.0.0.1', () => console.log('ready'))
}
