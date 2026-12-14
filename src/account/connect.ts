import { browserLifetime } from './browser.ts'
import { keys } from '../core/keys.ts'
import * as v from 'valibot'
import { check, parse, RecoveryKeyMismatch } from '../core/validation.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { locked } from '../core/lock.ts'
import { type Context, type RequestContext } from '../http/context.ts'
import { checkLink, createLink } from '../firefox/link.ts'
import { base64url32, keyId, profile } from '../firefox/identity.ts'
import { desktopCode, nativeCode } from '../firefox/codes.ts'
import { sessionKey } from './session-key.ts'
import { checkPage, pageBinding } from './page-binding.ts'
import { render, renderPage } from '../http/render.ts'
import { login } from '../ui/site.tsx'
import { connectAccount } from '../ui/connect.tsx'
import { syncUsername } from './handle.ts'
import { verifyGeneration } from '../space/generation.ts'
import { inspectSpace } from '../oauth/preflight.ts'

function authenticated({ did, req, origin }: Context) {
  check(did && req.headers.origin === origin, 403)
  return did
}

export function beginLogin(context: Context) {
  const { did, browser } = checkPage(context)
  const { db } = context
  check(!db.get(keys.resetPending(did)), 409)
  const transaction = random()
  const mobile = db.get(keys.mobileBrowser(browser))
  db.set(keys.login(hash(transaction)), { did, browser, mobile }, 120)
  const promptHandle = mobile ? undefined : db.get(keys.display(did))
  return { ...profile(did), transaction, mobile, promptHandle }
}

const loginData = v.object({
  kid: keyId,
  proof: base64url32,
  challenge: base64url32,
  jwe: v.pipe(v.string(), v.maxLength(4095)),
})

export function finishLogin(context: RequestContext) {
  const did = authenticated(context)
  const { db, browser, body, origin } = context
  const data = JSON.parse(body)
  const transaction = parse(v.string(), data?.transaction, 403)
  const flow = db.get(keys.login(hash(transaction)))
  check(browser && flow?.did === did && flow.browser === browser, 403)
  db.del(keys.login(hash(transaction)))
  if (flow.mobile) check(data.challenge === flow.mobile.code_challenge, 403)
  const { kid, challenge, jwe, proof } = parse(loginData, data)
  return locked(keys.link(did), async () => {
    check(db.get(keys.browser(browser)) === did && !db.get(keys.resetPending(did)), 403)
    const old = checkLink(db, did, origin, kid, proof)
    return locked('sync:' + did, async () => {
      const call = await context.getRemote(context.oauth, did)
      try {
        await verifyGeneration(call, did, kid, proof, old ? 'existing' : 'initialize')
      } catch (error) {
        // Another instance may have initialized the Space since setup rendered.
        if (error instanceof RecoveryKeyMismatch && db.get(keys.browser(browser)) === did)
          db.set(keys.existing(did), true, 600)
        throw error
      }
      // Logout or grant removal may have happened during remote verification.
      // Keep local issuance synchronous from this check through browser unlock.
      check(db.get(keys.browser(browser)) === did && !db.get(keys.resetPending(did)), 403)
      const active = old ?? createLink(db, did, origin, kid, proof)
      const authorization = { did, binding: hash(active.secret), challenge, jwe }
      const result = flow.mobile
        ? nativeCode(db, {
            ...authorization,
            scope: flow.mobile.scope,
            clientId: flow.mobile.clientId,
          })
        : desktopCode(db, authorization)
      const session = hash(sessionKeys(result.sessionToken).id)
      db.set(keys.onboarding(browser), { did, session }, 600)
      db.del(keys.setupDraft(browser))
      return { ...result, wrappingKey: sessionKey(context, true) }
    })
  })
}

export async function connectPage(context: RequestContext) {
  const { db, did, browser } = context
  if (!did || !browser) return renderPage(context, '/connect', login(), 'picker')
  if (db.get(keys.resetPending(did)))
    return new Response(null, { status: 303, headers: { location: '/reset' } })
  const hint = !!db.get(keys.link(did)) || db.get(keys.existing(did))
  if (hint === 'empty') db.del(keys.existing(did))
  // Legacy false hints could survive for ten minutes. Only trust a fresh,
  // single-use preflight absence, and overlap any remote read with the handle.
  const [username, existing] = await Promise.all([
    syncUsername(context, did),
    hint === true || hint === 'empty' ? false : inspectSpace(context, did).catch(() => undefined),
  ])
  check(db.get(keys.browser(browser)) === did, 403)
  if (existing) db.set(keys.existing(did), true, 600)
  // /finish may have completed while we were waiting.
  const linked =
    hint === true || existing || !!db.get(keys.link(did)) || db.get(keys.existing(did)) === true
  if (!linked && existing === undefined)
    return render(
      `<section class="sheet"><h1>Could not check your Firefox Space</h1>
       <p>We couldn’t tell whether you already have a recovery key. Keep your saved key.</p>
       <a href="/connect">Try again</a> or <a href="/signin">sign in again</a> and allow access to your Firefox Space.</section>`,
      'standard',
      503,
    )
  // Only the browser has the encrypted draft. Reloading must not rotate either key.
  let draftKey: string | undefined
  if (!linked) {
    const slot = keys.setupDraft(browser)
    draftKey = db.get(slot)
    if (!draftKey) {
      draftKey = hash(random())
      db.set(slot, draftKey, browserLifetime)
    }
  }
  return renderPage(
    context,
    '/connect',
    connectAccount(
      username,
      linked,
      !linked && !!db.get(keys.resetComplete(browser)),
      pageBinding(context),
      draftKey,
    ),
    'key',
  )
}
