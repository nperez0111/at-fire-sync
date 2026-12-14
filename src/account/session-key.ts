import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'

// Only the browser has the ciphertext. Never use a stable account-level key.
export function sessionKey({ db, did, browser, origin, req }: Context, unlock = false) {
  check(did && req.headers.origin === origin && db.get('browser:' + browser) === did, 403)
  const link = db.get('link:' + did)
  check(link?.origin === origin && !db.get('reset-pending:' + did), 403)
  const slot = 'unlock:' + browser
  if (unlock) db.set(slot, random(), 900)
  const nonce = db.get(slot)
  check(nonce, 403)
  return hash(
    JSON.stringify(['local recovery', nonce, browser, did, origin, link.secret, link.kid]),
  )
}
