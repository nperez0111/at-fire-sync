import * as v from 'valibot'
import { renewGrant, deviceLifetime } from './registry.ts'
import { check, parse } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { hawk } from '../core/hawk.ts'
import { keys } from '../core/keys.ts'
import { type Context } from '../http/context.ts'
import { type Store } from '../core/store.ts'
import { desktopClient, syncScope as sync } from './identity.ts'
import { issueAccess, linked, type DesktopGrant } from './grants.ts'

export function authenticateSession({ req, db, origin, body }: Context) {
  const typed = /^Bearer fxs_([0-9a-f]{64})$/.exec(req.headers.authorization || '')
  const id = hash(
    typed
      ? typed[1]
      : hawk(
          req,
          origin,
          body,
          db,
          (raw) => {
            const key = db.get(keys.session(hash(raw)))?.key
            check(key, 401)
            return Buffer.from(key, 'hex')
          },
          true,
        ),
  )
  const session: DesktopGrant | undefined = db.get(keys.session(id))
  check(session && linked(db, session), 401)
  // ESR uses Hawk; newer clients reuse its public identifier as a bearer token.
  // Never allow switching schemes after the first authenticated request.
  const scheme = typed ? 'bearer' : 'hawk'
  if (!session.scheme) {
    session.scheme = scheme
    if (typed) delete session.key
    db.set(keys.session(id), session, deviceLifetime)
  }
  check(session.scheme === scheme, 401)
  renewGrant(db, id, session)
  return { id, user: session.did }
}

const tokenRequest = v.variant('grant_type', [
  v.object({
    client_id: v.literal(desktopClient),
    grant_type: v.literal('authorization_code'),
    code: v.string(),
    code_verifier: v.string(),
  }),
  v.object({
    client_id: v.literal(desktopClient),
    grant_type: v.literal('fxa-credentials'),
    scope: v.string(),
  }),
])

export function desktopToken(db: Store, id: string, input: unknown) {
  const data = parse(tokenRequest, input)
  if (data.grant_type === 'authorization_code') {
    const key = keys.code(hash(data.code))
    const code = db.get(key)
    check(code?.id === id && code.challenge === hash(data.code_verifier), 401)
    db.del(key)
    return {
      ...issueAccess(db, id, sync + ' profile', false),
      keys_jwe: code.jwe,
      refresh_token: code.jwe ? random() : undefined,
    }
  }
  const { scope } = data
  check(
    scope.split(' ').every((s) => [sync, 'profile', 'profile:uid'].includes(s)),
    403,
  )
  return issueAccess(db, id, scope, false)
}
