import { keys } from '../core/keys.ts'
import { hash } from '../core/crypto.ts'
import { check, Failure } from '../core/validation.ts'
import type { Context } from '../http/context.ts'
import type { Link } from '../firefox/link.ts'
import { base64url32, keyId, secret } from '../firefox/identity.ts'
import * as v from 'valibot'

// A stale tab must close its view without erasing another session's saved key.
export class StaleSession extends Failure {
  constructor() {
    super(403)
  }
}

export function checkCurrent(value: unknown): asserts value {
  if (!value) throw new StaleSession()
}

// Tabs share cookies. Pin actions to the session that rendered the account,
// without exposing the browser lookup key or relying on a mutable handle.
export function pageBinding({ origin, did, browser }: Pick<Context, 'origin' | 'did' | 'browser'>) {
  check(did && browser, 403)
  return hash(JSON.stringify(['account page', origin, did, browser]))
}

// Local storage identity only. Existing envelopes used the first page binding.
// Never accept this value in place of the live session's page binding.
export async function continuityBinding(context: Context): Promise<string> {
  const { db, browser } = context
  check(browser && context.did, 403)
  return (await db.get(keys.continuity(browser))) ?? pageBinding(context)
}

// A new link must invalidate saved unlocks even if the same Sync key is reused.
export async function trustBinding(context: Context, link: Link | undefined, continuity?: string) {
  const { db, origin, did } = context
  if (
    !did ||
    !link ||
    link.did !== did ||
    link.origin !== origin ||
    !v.is(keyId, link.kid) ||
    !v.is(secret, link.secret) ||
    !v.is(base64url32, link.proof) ||
    !v.is(base64url32, link.generation) ||
    (await db.get(keys.resetPending(did)))
  )
    return
  return hash(
    JSON.stringify([
      'trusted unlock',
      origin,
      did,
      link.kid,
      continuity ?? (await continuityBinding(context)),
      link.secret,
    ]),
  )
}

export async function checkPage(context: Context) {
  const { db, did, browser, req, origin } = context
  check(req.headers.origin === origin, 403)
  checkCurrent(did && browser && req.headers['x-account-binding'] === pageBinding(context))
  checkCurrent((await db.get(keys.browser(browser))) === did)
  return { did, browser }
}
