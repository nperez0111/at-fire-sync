import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { locked } from '../core/lock.ts'
import { type Context } from '../http/context.ts'
import { checkLink, createLink } from './link.ts'
import { profile } from './identity.ts'
import { desktopCode, nativeCode } from './codes.ts'
import type { remote } from '../storage/spaces.ts'
import { verifyGeneration } from '../storage/recovery.ts'

function authenticated({ did, req, origin }: Context) {
  check(did && req.headers.origin === origin, 403)
  return did
}

export function beginLogin(context: Context) {
  const did = authenticated(context)
  const { db, browser } = context
  check(!db.get('reset-pending:' + did), 409)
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
  return locked('link:' + did, async () => {
    check(db.get('browser:' + browser) === did && !db.get('reset-pending:' + did), 403)
    const old = checkLink(db, did, origin, kid, proof)
    const active = await locked('sync:' + did, async () => {
      const call = await getRemote(context.oauth, did)
      await verifyGeneration(call, did, kid, proof)
      return old ?? createLink(db, did, origin, kid, proof)
    })
    const authorization = { did, binding: hash(active.secret), challenge, jwe }
    return flow.ios
      ? nativeCode(db, { ...authorization, scope: flow.ios.scope, clientId: flow.ios.clientId })
      : desktopCode(db, authorization)
  })
}
