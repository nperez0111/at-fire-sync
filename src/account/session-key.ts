import { keys } from '../core/keys.ts'
import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'

// Only the browser has the ciphertext. Never use a stable account-level key.
export async function sessionKey({ db, did, browser, origin, req }: Context, unlock = false) {
  check(
    did &&
      browser &&
      req.headers.origin === origin &&
      (await db.get(keys.browser(browser))) === did,
    403,
  )
  const link = await db.get(keys.link(did))
  check(link?.origin === origin && !(await db.get(keys.resetPending(did))), 403)
  const slot = keys.unlock(browser)
  if (unlock) await db.set(slot, random(), 900)
  const nonce = await db.get(slot)
  check(nonce, 403)
  return hash(
    JSON.stringify(['local recovery', nonce, browser, did, origin, link.secret, link.kid]),
  )
}
