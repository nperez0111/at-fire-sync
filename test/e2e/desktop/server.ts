// This isolated fixture substitutes AT sign-in, the PDS and the authenticator. It never
// starts in the deployed service. The listener is loopback-only.
import { createServer } from 'node:https'
import { readFileSync, writeFileSync } from 'node:fs'
import { did, provider } from './space.ts'
import { remote } from '../../../src/space/remote.ts'
import { hash } from '../../../src/core/crypto.ts'
import { open } from '../../../src/space/publish.ts'
import type { Link } from '../../../src/firefox/link.ts'

const tls = { key: readFileSync('/tmp/key.pem'), cert: readFileSync('/tmp/cert.pem') }
const host = process.argv[2]
if (host !== '127.0.0.1' && host !== '127.0.0.2') throw new Error('Expected a loopback host')
const port = 8443
const origin = `https://${host}:${port}`
const file = process.argv[3]
process.env.ORIGIN = origin
process.env.DB = ':memory:'
// The parent reads a single readiness line. A production bundle can enable
// request logging at compile time, which would eventually fill that pipe.
console.log = () => {}
const entry = new URL('../../../.output/server/index.mjs', import.meta.url)
const { mount }: typeof import('./entry.ts') = await import(entry.href)
const { db, records, oauth } = await provider(
  origin,
  readFileSync(file, 'utf8'),
  (data) => writeFileSync(file, data),
  // OAuth metadata requires a DNS name; only the browser uses the loopback IP.
  `https://sync-${host.at(-1)}.example.org`,
)
const app = mount(db, origin, { oauth })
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
  let holdReceipt: string | undefined
  let releaseReceipt: (() => void) | undefined
  createServer(tls, async (req, res) => {
    const url = new URL(req.url!, origin)
    const route = req.method + ' ' + url.pathname
    // Delay the write receipt, whether or not the client cached the affected rows.
    if (route === 'POST /test-receipt/bookmarks' || route === 'POST /test-receipt/rename') {
      holdReceipt = route.endsWith('/rename')
        ? 'POST /settings/rename'
        : 'POST /api/bookmarks/storage/bookmarks'
      return res.end('armed')
    }
    if (route === 'POST /test-receipt/status') {
      return res.end(releaseReceipt ? 'waiting' : 'idle')
    }
    if (route === 'POST /test-receipt/release') {
      holdReceipt = undefined
      releaseReceipt?.()
      releaseReceipt = undefined
      return res.end('released')
    }
    if (route === 'GET /at-fire-sync-tab') {
      res.setHeader('content-type', 'text/html')
      return res.end('<title>at-fire-sync-tab</title>')
    }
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
        cookie: expire ? '' : (req.headers.cookie ?? ''),
      },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    })
    const headers = new Headers(response.headers)
    // The test-only narrow screen embeds the settings UI in a same-origin frame.
    if (url.pathname === '/settings/clients') {
      headers.delete('x-frame-options')
      const policy = headers.get('content-security-policy')
      if (policy)
        headers.set(
          'content-security-policy',
          policy.replace("frame-ancestors 'none'", "frame-ancestors 'self'"),
        )
    }
    if (holdReceipt === route) {
      holdReceipt = undefined
      await new Promise<void>((resolve) => {
        releaseReceipt = resolve
      })
    }
    res.writeHead(response.status, {
      ...Object.fromEntries(headers),
      'set-cookie': headers.getSetCookie(),
    })
    res.end(Buffer.from(await response.arrayBuffer()))
    if (res.statusCode >= 400) console.error('Desktop request failed', res.statusCode)
  }).listen(port, host, () => process.stdout.write(`ready ${signingFingerprint}\n`))
}
