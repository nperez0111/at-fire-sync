import * as v from 'valibot'
import { renewGrant, deviceLifetime, withGrant } from './registry.ts'
import { check, parse } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { hawk } from '../core/hawk.ts'
import { keys } from '../core/keys.ts'
import { type Context } from '../http/context.ts'
import { type Store } from '../core/store.ts'
import { desktopClient, syncScope as sync } from './identity.ts'
import { issueAccess } from './grants.ts'

export async function authenticateSession({ req, db, origin, body }: Context) {
  const typed = /^Bearer fxs_([0-9a-f]{64})$/.exec(req.headers.authorization || '')
  const id = hash(
    typed
      ? typed[1]
      : await hawk(
          req,
          origin,
          body,
          db,
          async (raw) => {
            const key = (await db.get(keys.session(hash(raw))))?.key
            check(key, 401)
            return Buffer.from(key, 'hex')
          },
          true,
        ),
  )
  return withGrant(db, keys.session(id), async (session) => {
    check(!('sessionId' in session), 401)
    // ESR uses Hawk; newer clients reuse its public identifier as a bearer token.
    // Never allow switching schemes after the first authenticated request.
    const scheme = typed ? 'bearer' : 'hawk'
    if (!session.scheme) {
      session.scheme = scheme
      if (typed) delete session.key
      await db.set(keys.session(id), session, deviceLifetime)
    }
    check(session.scheme === scheme, 401)
    await renewGrant(db, id, session)
    return { id, user: session.did }
  })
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

export async function desktopToken(db: Store, id: string, input: unknown) {
  const data = parse(tokenRequest, input)
  return withGrant(db, keys.session(id), async () => {
    if (data.grant_type === 'authorization_code') {
      const code = await db.consume(keys.code(hash(data.code)))
      check(code?.id === id && code.challenge === hash(data.code_verifier), 401)
      return {
        ...(await issueAccess(db, id, sync + ' profile', false)),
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
  })
}
