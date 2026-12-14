// This isolated fixture substitutes AT sign-in and the PDS only. It never
// starts in the deployed service. The listener is loopback-only.
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'
import { browserCookie, testApp } from './app.ts'
import { Failure, hash, html, Store } from '../src/core/shared.ts'
import { login } from '../src/ui/site.tsx'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const tls = { key: readFileSync('/tmp/key.pem'), cert: readFileSync('/tmp/cert.pem') }
const records = new Map()
function encryptedBookmarks() {
  const head = [...records.values()].find((r) => r.value.prefix)?.value
  if (!head) return false
  const parts = Array.from(
    { length: head.count },
    (_, i) => records.get(`${head.prefix}-${i}`).value.content,
  )
  const data = Buffer.from(parts.join(''), 'base64').toString()
  const bookmarks = JSON.parse(data).collections[':bookmarks']?.items ?? {}
  return (
    !data.includes('AT Firefox integration bookmark') &&
    !data.includes('example.org/at-firefox-test') &&
    Object.keys(bookmarks).length > 0 &&
    Object.values(bookmarks).every((item) => {
      const { ciphertext, IV, hmac } = JSON.parse((item as { payload: string }).payload)
      return ciphertext && IV && hmac
    })
  )
}
const repository = async () => async (op: string, args: any) => {
  if (op === 'getSpace')
    return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
  if (op === 'getRecord') return records.get(args.rkey) ?? null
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
  createServer(tls, async (req, res) => {
    const url = new URL(req.url!, origin)
    if (url.pathname === '/') url.pathname = '/connect'
    const route = req.method + ' ' + url.pathname
    if (route === 'GET /narrow') {
      res.setHeader('content-type', 'text/html')
      return res.end('<iframe width="360" height="740" src="/settings/clients"></iframe>')
    }
    if (route === 'GET /test-picker') {
      return html(res, '<script src="/mock-search.js"></script>' + login('/settings/clients'))
    }
    if (route === 'GET /mock-search.js') {
      res.setHeader('content-type', 'text/javascript')
      return res.end(`
        window.fetch = async (input) => {
          const url = new URL(input)
          if (url.origin !== 'https://typeahead.waow.tech' || url.searchParams.get('q') !== 'alice')
            return new Response(null, {status:503})
          return Response.json({actors:[{handle:"alice.example.org",did:"${did}"}]})
        }
        document.addEventListener('submit', event => {
          event.preventDefault()
          document.body.dataset.submission = JSON.stringify(Object.fromEntries(new FormData(event.target)))
        })
      `)
    }
    if (
      [
        '/theme.js',
        '/signin.js',
        '/typeahead.js',
        '/typeahead.css',
        '/setup.js',
        '/site.css',
        '/setup.css',
        '/space.ttf',
        '/mark.svg',
      ].includes(url.pathname)
    ) {
      res.setHeader(
        'content-type',
        url.pathname.endsWith('.js')
          ? 'text/javascript'
          : url.pathname.endsWith('.css')
            ? 'text/css'
            : 'application/octet-stream',
      )
      return res.end(readFileSync('.output/public' + url.pathname))
    }
    const chunks = []
    for await (const part of req) chunks.push(part)
    const response = await app.request(url.href, {
      method: req.method,
      headers: {
        ...Object.fromEntries(
          Object.entries(req.headers).map(([name, value]) => [name, String(value)]),
        ),
        cookie,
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
    if (route.endsWith('/storage/bookmarks') && res.statusCode === 200 && encryptedBookmarks()) {
      console.log('encrypted bookmarks')
    }
    if (res.statusCode >= 400) console.error(route, res.statusCode)
  }).listen(port, '127.0.0.1', () => console.log('ready'))
}
