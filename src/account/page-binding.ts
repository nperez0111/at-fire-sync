import { keys } from '../core/keys.ts'
import { hash } from '../core/crypto.ts'
import { check } from '../core/validation.ts'
import type { Context } from '../http/context.ts'

// Tabs share cookies. Pin actions to the session that rendered the account,
// without exposing the browser lookup key or relying on a mutable handle.
export function pageBinding({ origin, did, browser }: Pick<Context, 'origin' | 'did' | 'browser'>) {
  check(did && browser, 403)
  return hash(JSON.stringify(['account page', origin, did, browser]))
}

export async function checkPage(context: Context) {
  const { db, did, browser, req, origin } = context
  check(did && browser && req.headers.origin === origin, 403)
  check(req.headers['x-account-binding'] === pageBinding(context), 403)
  check((await db.get(keys.browser(browser))) === did, 403)
  return { did, browser }
}
