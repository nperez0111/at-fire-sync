import { handler } from '../http/handler.ts'
import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { now } from '../core/time.ts'
import { nativeRequest } from '../firefox/native.ts'
import { redirectWithCookie } from '../account/browser.ts'

let minute = 0,
  attempts = 0
const sources = new Map<string, number>()
export default handler(async ({ db, oauth, origin, scope, body }, event) => {
  check(event.req.headers.get('origin') === origin, 403)
  if (minute !== Math.floor(now() / 60)) {
    minute = Math.floor(now() / 60)
    attempts = 0
    sources.clear()
  }
  const source = event.req.headers.get('x-real-ip') || 'direct'
  const n = (sources.get(source) || 0) + 1
  check(n <= 10, 429)
  check(++attempts <= 60, 429)
  sources.set(source, n)
  const form = new URLSearchParams(body)
  const handle = form.get('handle')?.trim().replace(/^@/, '').toLowerCase()
  check(handle && handle.length <= 253 && /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(handle))
  const flow = random()
  db.set('login-start:' + hash(flow), Date.now(), 600)
  const ios = form.get('ios')
  const target = form.get('return') || ''
  if (!ios && ['/settings', '/settings/clients', '/pair'].includes(target))
    db.set('return:' + hash(flow), target, 600)
  if (ios) {
    check(ios.length <= 8192)
    db.set(
      'ios-flow:' + hash(flow),
      nativeRequest(new URLSearchParams(Buffer.from(ios, 'base64url').toString())),
      600,
    )
  }
  const dest = await oauth.authorize(handle, { scope, state: flow })
  return redirectWithCookie(event, '__Host-flow', flow, dest.href)
})
