import { check } from '../core/validation.ts'
import { hash, random, sessionKeys } from '../core/crypto.ts'
import { locked } from '../core/lock.ts'
import { type Context, type RequestContext } from '../http/context.ts'
import { checkLink, createLink } from '../firefox/link.ts'
import { profile } from '../firefox/identity.ts'
import { desktopCode, nativeCode } from '../firefox/codes.ts'
import { sessionKey } from './session-key.ts'
import { checkPage, pageBinding } from './page-binding.ts'
import { render } from '../http/render.ts'
import { login } from '../ui/site.tsx'
import { connectAccount } from '../ui/connect.tsx'
import { syncUsername } from './handle.ts'
import { generationDigest, verifyGeneration } from '../space/generation.ts'

function authenticated({ did, req, origin }: Context) {
  check(did && req.headers.origin === origin, 403)
  return did
}

export function beginLogin(context: Context) {
  const { did, browser } = checkPage(context)
  const { db } = context
  check(!db.get('reset-pending:' + did), 409)
  const transaction = random()
  const ios = db.get('ios-browser:' + browser)
  db.set('login:' + hash(transaction), { did, browser, ios }, 120)
  return { ...profile(did), transaction, ios }
}

export function finishLogin(context: RequestContext) {
  const did = authenticated(context)
  const { db, browser, body, origin } = context
  const { kid, challenge, jwe, transaction, proof } = JSON.parse(body)
  check(typeof transaction === 'string', 403)
  const flow = db.get('login:' + hash(transaction))
  check(flow?.did === did && flow.browser === browser, 403)
  db.del('login:' + hash(transaction))
  if (flow.ios) check(challenge === flow.ios.code_challenge, 403)
  check(/^[A-Za-z0-9_-]{43}$/.test(challenge) && typeof jwe === 'string' && jwe.length < 4096)
  return locked('link:' + did, async () => {
    check(db.get('browser:' + browser) === did && !db.get('reset-pending:' + did), 403)
    const old = checkLink(db, did, origin, kid, proof)
    return locked('sync:' + did, async () => {
      const call = await context.getRemote(context.oauth, did)
      await verifyGeneration(call, did, kid, proof, old ? 'existing' : 'initialize')
      // Logout or grant removal may have happened during remote verification.
      // Keep local issuance synchronous from this check through browser unlock.
      check(db.get('browser:' + browser) === did && !db.get('reset-pending:' + did), 403)
      const active = old ?? createLink(db, did, origin, kid, proof)
      // Legacy links retain only hash(proof). Upgrade after proof verification without rotating grants.
      if (old && !old.generation)
        db.set('link:' + did, { ...old, generation: generationDigest(did, kid, proof) })
      const authorization = { did, binding: hash(active.secret), challenge, jwe }
      const result = flow.ios
        ? nativeCode(db, { ...authorization, scope: flow.ios.scope, clientId: flow.ios.clientId })
        : desktopCode(db, authorization)
      const session = hash(sessionKeys(result.sessionToken).id)
      db.set('onboarding:' + browser, { did, session }, 600)
      return { ...result, wrappingKey: sessionKey(context, true) }
    })
  })
}

export async function connectPage(context: Context) {
  const { db, did, browser } = context
  if (!did) return render(login(), 'picker')
  if (db.get('reset-pending:' + did))
    return new Response(null, { status: 303, headers: { location: '/reset' } })
  const linked = !!db.get('link:' + did) || !!db.get('existing:' + did)
  return render(
    connectAccount(
      await syncUsername(context, did),
      linked,
      !linked && !!db.get('reset-complete:' + browser),
      pageBinding(context),
    ),
    'key',
  )
}
