import * as v from 'valibot'
import { renewGrant, deviceLifetime, withGrant } from './registry.ts'
import { check, checkAuth, parse } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { hawk } from '../core/hawk.ts'
import { keys } from '../core/keys.ts'
import { type Context } from '../http/context.ts'
import { desktopClient, syncScope as sync } from './identity.ts'
import { issueAccess, type DesktopGrant } from './grants.ts'

export async function withDesktop<T>(
  { req, db, origin, body }: Context,
  run: (id: string, session: DesktopGrant) => Promise<T>,
) {
  const typed = /^Bearer fxs_([0-9a-f]{64})$/.exec(req.headers.authorization || '')
  // Claim the nonce independently of any rollback, then recheck the proof under lock.
  let proof: DesktopGrant | undefined
  const id = hash(
    typed
      ? typed[1]
      : await hawk(
          req,
          origin,
          body,
          db,
          async (raw) => {
            proof = await db.get(keys.session(hash(raw)))
            checkAuth(proof?.key, proof?.scheme === 'bearer' ? 'scheme' : 'grant_lookup')
            return Buffer.from(proof.key, 'hex')
          },
          true,
        ),
  )
  return withGrant(
    db,
    keys.session(id),
    async (session) => {
      checkAuth(
        !('sessionId' in session) && (typed || session.key === proof?.key),
        'grant_validation',
      )
      // ESR uses Hawk; newer clients reuse its public identifier as a bearer token.
      // Never allow switching schemes after the first authenticated request.
      const scheme = typed ? 'bearer' : 'hawk'
      if (!session.scheme) {
        session.scheme = scheme
        if (typed) delete session.key
        await db.set(keys.session(id), session, deviceLifetime)
      }
      checkAuth(session.scheme === scheme, 'scheme')
      await renewGrant(db, id, session)
      return run(id, session)
    },
    proof?.did,
  )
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

export async function desktopToken(ctx: Context, body: Record<string, unknown>) {
  const { db } = ctx
  return withDesktop(ctx, async (id) => {
    const data = parse(tokenRequest, body)
    if (data.grant_type === 'authorization_code') {
      const code = await db.consume(keys.code(hash(data.code)))
      checkAuth(code, 'code_lookup')
      checkAuth(code.id === id && code.challenge === hash(data.code_verifier), 'code_validation')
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
