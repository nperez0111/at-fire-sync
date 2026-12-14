import type { IncomingMessage } from 'node:http'
import { createHash, createHmac, randomBytes, timingSafeEqual, hkdfSync } from 'node:crypto'
import type { Store } from './store.ts'
import { now } from './time.ts'
import { check } from './validation.ts'
export const random = () => randomBytes(32).toString('hex')
export const hash = (s: string) => createHash('sha256').update(s).digest('base64url')
export const mac = (key: string | Buffer, s: string) =>
  createHmac('sha256', key).update(s).digest('base64')
export function sessionKeys(token: string) {
  const data = Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(token, 'hex'),
      '',
      'identity.mozilla.com/picl/v1/sessionToken',
      64,
    ),
  )
  return { id: data.subarray(0, 32).toString('hex'), key: data.subarray(32) }
}
export function hawk(
  req: Pick<IncomingMessage, 'headers' | 'method' | 'url'>,
  origin: string,
  body: string,
  db: Store,
  lookup: (id: string) => string | Buffer,
  requireHash = false,
) {
  const header = req.headers.authorization ?? ''
  check(/^Hawk /i.test(header), 401)
  const fields: Record<string, string> = Object.create(null)
  for (const pair of header.slice(5).split(',')) {
    const m = /^\s*(id|ts|nonce|mac|hash|ext)="([^"\\]*)"\s*$/.exec(pair)
    check(m && !(m[1] in fields), 401)
    fields[m[1]] = m[2]
  }
  const { id, ts, nonce, mac: signature, hash: payload = '', ext = '' } = fields
  check(id && nonce && signature && /^\d+$/.test(ts) && Math.abs(+ts - now()) < 300, 401)
  const key = lookup(id)
  const url = new URL(origin)
  const text = [
    'hawk.1.header',
    ts,
    nonce,
    req.method,
    req.url,
    url.hostname,
    url.port || 443,
    payload,
    ext,
    '',
  ].join('\n')
  const expected = Buffer.from(mac(key, text))
  const actual = Buffer.from(signature)
  check(expected.length === actual.length && timingSafeEqual(expected, actual), 401)
  if (payload || (requireHash && body)) {
    const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase() || ''
    check(
      payload ===
        createHash('sha256').update(`hawk.1.payload\n${type}\n${body}\n`).digest('base64'),
      401,
    )
  }
  const replay = 'nonce:' + hash(JSON.stringify([id, ts, nonce]))
  check(!db.get(replay), 401)
  db.set(replay, true, 610)
  return id
}
