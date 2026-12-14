import { renewGrant, deviceLifetime } from './registry.ts'
import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { hawk } from '../core/hawk.ts'
import { type Context } from '../http/context.ts'
import { type Store } from '../core/store.ts'
import { desktopClient, syncScope as sync } from './identity.ts'
import { desktopKey, linked, type DesktopGrant } from './grants.ts'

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
            const key = db.get(desktopKey(hash(raw)))?.key
            check(key, 401)
            return Buffer.from(key, 'hex')
          },
          true,
        ),
  )
  const session: DesktopGrant | undefined = db.get(desktopKey(id))
  check(session && linked(db, session), 401)
  // ESR uses Hawk; newer clients reuse its public identifier as a bearer token.
  // Never allow switching schemes after the first authenticated request.
  const scheme = typed ? 'bearer' : 'hawk'
  if (!session.scheme) {
    session.scheme = scheme
    if (typed) delete session.key
    db.set(desktopKey(id), session, deviceLifetime)
  }
  check(session.scheme === scheme, 401)
  renewGrant(db, session.did, id, false)
  return { id, user: session.did }
}

export function desktopToken(db: Store, id: string, data: Record<string, string>) {
  check(data.client_id === desktopClient)
  let jwe, scope
  if (data.grant_type === 'authorization_code') {
    const code = db.get('code:' + hash(data.code))
    check(code?.id === id && code.challenge === hash(data.code_verifier), 401)
    db.del('code:' + hash(data.code))
    jwe = code.jwe
    scope = sync + ' profile'
  } else {
    check(data.grant_type === 'fxa-credentials' && typeof data.scope === 'string')
    scope = data.scope
  }
  check(
    scope.split(' ').every((s: string) => [sync, 'profile', 'profile:uid'].includes(s)),
    403,
  )
  const token = random()
  db.set('access:' + hash(token), { id, scope: scope.split(' ') }, 3600)
  return {
    access_token: token,
    token_type: 'bearer',
    expires_in: 3600,
    scope,
    keys_jwe: jwe,
    refresh_token: jwe ? random() : undefined,
  }
}
