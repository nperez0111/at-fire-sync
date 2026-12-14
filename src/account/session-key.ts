import { check, hash, type Context } from '../core/shared.ts'

// Only the browser has the ciphertext. Never use a stable account-level key.
export function sessionKey({ db, did, browser, origin, req }: Context) {
  check(did && req.headers.origin === origin && db.get('browser:' + browser) === did, 403)
  const link = db.get('link:' + did)
  check(link?.origin === origin && !db.get('reset-pending:' + did), 403)
  return hash(JSON.stringify(['local recovery v1', browser, did, origin, link.secret, link.kid]))
}
