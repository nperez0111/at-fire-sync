import { accountTransaction, withSyncLock } from './transaction.ts'
import { browserLifetime } from './browser.ts'
import { keys } from '../core/keys.ts'
import * as v from 'valibot'
import { check, parse, RecoveryKeyMismatch } from '../core/validation.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { type Context, type RequestContext } from '../http/context.ts'
import { checkLink, createLink } from '../firefox/link.ts'
import { base64url32, keyId, profile } from '../firefox/identity.ts'
import { desktopCode, nativeCode } from '../firefox/codes.ts'
import { sessionKey } from './session-key.ts'
import { checkPage, continuityBinding, pageBinding, trustBinding } from './page-binding.ts'
import type { ConnectPage } from '../../shared/auth.ts'
import { syncUsername } from './handle.ts'
import { generationDigest, verifyGeneration } from '../space/generation.ts'
import { UnsupportedFormat } from '../space/format.ts'
import { inspectSpace } from '../oauth/preflight.ts'

function authenticated({ did, req, origin }: Context) {
  check(did && req.headers.origin === origin, 403)
  return did
}

export async function beginLogin(context: Context) {
  check(context.did, 403)
  return accountTransaction(context.db, context.did, async () => {
    const { did, browser } = await checkPage(context)
    const { db } = context
    check(!(await db.get(keys.resetPending(did))), 409)
    const transaction = random()
    const mobile = await db.get(keys.mobileBrowser(browser))
    await db.set(keys.login(hash(transaction)), { did, browser, mobile }, 120)
    const promptHandle = mobile ? undefined : await db.get(keys.display(did))
    return { ...profile(did), transaction, mobile, promptHandle, did }
  })
}

const loginData = v.object({
  kid: keyId,
  proof: base64url32,
  challenge: base64url32,
  jwe: v.pipe(v.string(), v.maxLength(4095)),
})

export async function finishLogin(context: RequestContext) {
  const did = authenticated(context)
  const { db, browser, body, origin } = context
  const data = JSON.parse(body)
  const transaction = parse(v.string(), data?.transaction, 403)
  check(browser, 403)
  const flow = await accountTransaction(db, did, async () => {
    const flow = await db.consume(keys.login(hash(transaction)))
    check(flow?.did === did && flow.browser === browser, 403)
    return flow
  })
  if (flow.mobile) check(data.challenge === flow.mobile.code_challenge, 403)
  const { kid, challenge, jwe, proof } = parse(loginData, data)
  return withSyncLock(db, did, async () => {
    check(
      (await db.get(keys.browser(browser))) === did && !(await db.get(keys.resetPending(did))),
      403,
    )
    const old = await checkLink(db, did, origin, kid, proof)
    const call = await context.getRemote(context.oauth, did)
    try {
      await verifyGeneration(call, did, kid, proof, old ? 'existing' : 'initialize')
    } catch (error) {
      // The generation proof matched, but a retained Space was absent from
      // the offline migration inventory. No link, device or proof is saved.
      if (!old && error instanceof UnsupportedFormat && error.format === 2)
        await accountTransaction(db, did, async () => {
          if (
            (await db.get(keys.browser(browser))) !== did ||
            (await db.get(keys.resetPending(did)))
          )
            return
          await db.set(
            keys.retainedSpace(did),
            {
              did,
              kid,
              origin,
              generation: generationDigest(did, kid, proof),
            },
            86400,
          )
        })
      // Another instance may have initialized the Space since setup rendered.
      if (error instanceof RecoveryKeyMismatch)
        await accountTransaction(db, did, async () => {
          if ((await db.get(keys.browser(browser))) === did)
            await db.set(keys.existing(did), true, 600)
        })
      throw error
    }
    // Logout or grant removal may have happened during remote verification.
    // Keep local issuance atomic from this check through browser unlock.
    return accountTransaction(db, did, async () => {
      check(
        (await db.get(keys.browser(browser))) === did && !(await db.get(keys.resetPending(did))),
        403,
      )
      const active = old ?? (await createLink(db, did, origin, kid, proof))
      if (!old) await db.del(keys.retainedSpace(did))
      const authorization = { did, binding: hash(active.secret), challenge, jwe }
      const result = flow.mobile
        ? await nativeCode(db, {
            ...authorization,
            scope: flow.mobile.scope,
            clientId: flow.mobile.clientId,
          })
        : await desktopCode(db, authorization)
      const session = hash(sessionKeys(result.sessionToken).id)
      await db.set(keys.onboarding(browser), { did, session }, 600)
      await db.del(keys.setupDraft(browser))
      const continuity = await continuityBinding(context)
      return {
        ...result,
        wrappingKey: await sessionKey(context, true),
        workspace: {
          did,
          binding: pageBinding(context),
          continuityBinding: continuity,
          keyId: active.kid,
          trustBinding: await trustBinding(context, active, continuity),
        },
      }
    })
  })
}

export async function connectPage(
  context: RequestContext,
): Promise<ConnectPage | { redirect: string }> {
  const { db, did, browser } = context
  if (!did || !browser) return { redirect: '/signin?returnTo=/connect' }
  if (await db.get(keys.resetPending(did))) return { redirect: '/reset' }
  const hint = await accountTransaction(db, did, async () => {
    const hint = !!(await db.get(keys.link(did))) || (await db.get(keys.existing(did)))
    if (hint === 'empty') await db.del(keys.existing(did))
    return hint
  })
  // Legacy false hints could survive for ten minutes. Only trust a fresh,
  // single-use preflight absence, and overlap any remote read with the handle.
  const [username, existing] = await Promise.all([
    syncUsername(context, did),
    hint === true || hint === 'empty' ? false : inspectSpace(context, did).catch(() => undefined),
  ])
  return accountTransaction(db, did, async () => {
    check((await db.get(keys.browser(browser))) === did, 403)
    if (existing) await db.set(keys.existing(did), true, 600)
    // /finish may have completed while we were waiting.
    const linked =
      hint === true ||
      existing ||
      !!(await db.get(keys.link(did))) ||
      (await db.get(keys.existing(did))) === true
    if (!linked && existing === undefined) return { unavailable: true, status: 503 } as const
    // Only a confirmed empty Space can start setup. Reloads and concurrent
    // tabs must keep using the same key for the encrypted browser draft.
    const slot = keys.setupDraft(browser)
    if (!linked && !(await db.get(slot))) await db.set(slot, hash(random()), browserLifetime)
    return {
      username,
      linked,
      reset: !linked && !!(await db.get(keys.resetComplete(browser))),
      binding: pageBinding(context),
    }
  })
}

// Keep the draft wrapping key out of both HTML and the Nuxt payload.
export async function setupDraft(context: RequestContext) {
  check(context.did, 403)
  return accountTransaction(context.db, context.did, async () => {
    const { did, browser } = await checkPage(context)
    const { db } = context
    check(
      !(await db.get(keys.resetPending(did))) &&
        !(await db.get(keys.link(did))) &&
        (await db.get(keys.existing(did))) !== true,
      409,
    )
    const draftKey = await db.get(keys.setupDraft(browser))
    check(draftKey, 409)
    return { draftKey }
  })
}
