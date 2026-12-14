import { keys } from '../core/keys.ts'
import * as v from 'valibot'
import { check, parse } from '../core/validation.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { locked } from '../core/lock.ts'
import { type Context, type RequestContext } from '../http/context.ts'
import { checkLink, createLink } from '../firefox/link.ts'
import { base64url32, keyId, profile } from '../firefox/identity.ts'
import { desktopCode, nativeCode } from '../firefox/codes.ts'
import { sessionKey } from './session-key.ts'
import { checkPage, pageBinding } from './page-binding.ts'
import { render } from '../http/render.ts'
import { login } from '../ui/site.tsx'
import { connectAccount } from '../ui/connect.tsx'
import { syncUsername } from './handle.ts'
import { verifyGeneration } from '../space/generation.ts'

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
      await verifyGeneration(call, did, kid, proof, old ? 'existing' : 'initialize')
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

export async function connectPage(context: Context) {
  const { db, did, browser } = context
  if (!did || !browser) return render(login(), 'picker')
  if (db.get(keys.resetPending(did)))
    return new Response(null, { status: 303, headers: { location: '/reset' } })
  const username = await syncUsername(context, did)
  check(db.get(keys.browser(browser)) === did, 403)
  const linked = !!db.get(keys.link(did)) || !!db.get(keys.existing(did))
  // Only the browser has the encrypted draft. Reloading must not rotate either key.
  let draftKey: string | undefined
  if (!linked) {
    const slot = keys.setupDraft(browser)
    draftKey = db.get(slot)
    if (!draftKey) {
      draftKey = hash(random())
      db.set(slot, draftKey, 900)
    }
  }
  return render(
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
