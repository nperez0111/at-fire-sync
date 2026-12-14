import { check, hash, locked, random, type Context } from '../core/shared.ts'
import { createLink } from './link.ts'
import { profile, validKey } from './identity.ts'
import { desktopCode, nativeCode } from './codes.ts'
import { personal, remote } from '../storage/spaces.ts'

function authenticated({ did, req, origin }: Context) {
  check(did && req.headers.origin === origin, 403)
  return did
}

export function beginLogin(context: Context) {
  const did = authenticated(context)
  const { db, browser } = context
  const transaction = random()
  const ios = db.get('ios-browser:' + browser)
  db.set('login:' + hash(transaction), { did, browser, ios }, 120)
  return { ...profile(did), transaction, ios }
}

export function finishLogin(context: Context, getRemote: typeof remote) {
  const did = authenticated(context)
  const { db, browser, body, origin } = context
  const { kid, challenge, jwe, transaction, proof } = JSON.parse(body)
  check(typeof transaction === 'string', 403)
  const flow = db.get('login:' + hash(transaction))
  check(flow?.did === did && flow.browser === browser, 403)
  db.del('login:' + hash(transaction))
  if (flow.ios) check(challenge === flow.ios.code_challenge, 403)
  check(/^[A-Za-z0-9_-]{43}$/.test(challenge) && typeof jwe === 'string' && jwe.length < 4096)
  check(typeof proof === 'string' && /^[\w-]{43}$/.test(proof) && validKey(kid))
  return locked('link:' + did, async () => {
    const old = db.get('link:' + did)
    check(!old || (old.origin === origin && old.proof === hash(proof) && old.kid === kid), 409)
    const active = await locked('sync:' + did, async () => {
      await personal(await getRemote(context.oauth, did), did, true)
      return old ?? createLink(db, did, origin, kid, proof)
    })
    const authorization = { did, binding: hash(active.secret), challenge, jwe }
    return flow.ios
      ? nativeCode(db, { ...authorization, scope: flow.ios.scope, clientId: flow.ios.clientId })
      : desktopCode(db, authorization)
  })
}
