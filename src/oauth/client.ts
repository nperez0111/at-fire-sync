import { accountTransaction } from '../account/transaction.ts'
import { revokeBrowsers } from '../account/revoke.ts'
import { canSignIn, type SignupPolicy } from '../account/signups.ts'
import { generateKeyPairSync } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { hash, random } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { check } from '../core/validation.ts'
import { JoseKey } from '@atproto/jwk-jose'
import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { oauthFetch, oauthLock } from './restore.ts'
import { type Store } from '../core/store.ts'
import { forgetCheck } from './checks.ts'

// The SDK persists tokens before returning the authenticated DID to our callback.
// Check the flow there too, so an outstanding login cannot restore a deleted grant.
export type LoginFlow = {
  started: number
  issued?: string
  signups?: SignupPolicy
  refused?: boolean
}
type Callback = (LoginFlow | { did: string; browser: string }) & { generation?: string }
export const authorization = new AsyncLocalStorage<Callback>()

// The SDK deletes by DID alone, sometimes after releasing its refresh lock.
// Pin each session to its login, and each individual request to the exact
// credentials it used (including any refresh it performed itself).
type GrantUse = { did: string; generation?: string; revision?: string }
const usage = new AsyncLocalStorage<GrantUse>()

export function withGrant<T>(did: string, run: () => T, generation?: string) {
  return usage.run({ did, generation }, run)
}

class OAuthClient extends NodeOAuthClient {
  override restore(...args: Parameters<NodeOAuthClient['restore']>) {
    return withGrant(args[0], () => super.restore(...args))
  }

  override revoke(did: string) {
    return withGrant(did, () => super.revoke(did))
  }

  protected override createSession(...args: Parameters<NodeOAuthClient['createSession']>) {
    const session = super.createSession(...args)
    const generation = authorization.getStore()?.generation ?? usage.getStore()?.generation
    const wrap =
      <A extends unknown[], R>(fn: (...args: A) => R) =>
      (...args: A) =>
        withGrant(session.did, () => fn.apply(session, args), generation)
    session.fetchHandler = wrap(session.fetchHandler)
    session.getTokenInfo = wrap(session.getTokenInfo)
    session.signOut = wrap(session.signOut)
    return session
  }
}

function revision(value: unknown) {
  return hash(JSON.stringify(value))
}

export async function currentLogin(db: Store, did: string, started: number) {
  check(started > ((await db.get(keys.resetAt(did))) ?? -1), 403)
  check(started > ((await db.get(keys.deletedAt(hash(did)))) ?? -1), 403)
}

export function grantStore(db: Store) {
  const store = db.adapter(keys.at.prefix)
  // The SDK reads and revokes an existing grant *before* storing a replacement,
  // then attempts deletion again if persistence fails. Fence all three operations.
  async function checkCallback(did: string) {
    const flow = authorization.getStore()
    if (!flow) return false
    if ('did' in flow)
      check(flow.did === did && (await db.get(keys.browser(flow.browser))) === did, 403)
    else {
      await currentLogin(db, did, flow.started)
      // Check the provider's DID before the SDK can replace a local grant.
      if (flow.signups && !(await canSignIn(db, flow.signups, did))) {
        flow.refused = true
        check(false, 403)
      }
    }
    return true
  }
  return {
    async get(did: string) {
      if (!authorization.getStore()) {
        const value = await store.get(did)
        const use = usage.getStore()
        if (use && value) {
          // Existing rows predate generation IDs. Their DPoP key survives refresh.
          const generation = value.generation ?? revision(value.dpopJwk ?? value)
          const current = revision(value)
          check(use.did === did && (!use.generation || use.generation === generation), 403)
          check(!use.revision || use.revision === current, 403)
          use.generation = generation
          use.revision = current
        }
        return value
      }
      return accountTransaction(db, did, async () => {
        await checkCallback(did)
        return store.get(did)
      })
    },
    async set(did: string, value: object) {
      const flow = authorization.getStore()
      if (!flow) {
        const use = usage.getStore()
        check(use?.did === did && use.revision, 403)
        const next = { ...value, generation: use.generation }
        await accountTransaction(db, did, async () => {
          const current = await store.get(did)
          check(current && use.revision === revision(current), 403)
          await store.set(did, next)
        })
        use.revision = revision(next)
        return
      }
      // SessionGetter holds this requestLock throughout refresh, but callback
      // writes are outside it. Serialize replacement with those refreshes too.
      const generation = random()
      await db.locked(`@atproto-oauth-client-${did}`, () =>
        accountTransaction(db, did, async () => {
          await checkCallback(did)
          await store.set(did, { ...value, generation })
        }),
      )
      flow.generation = generation
      if ('started' in flow) flow.issued = did
    },
    async del(did: string) {
      // A callback replaces the root in one write. Neither the SDK's preliminary
      // revoke nor its failure cleanup may delete a concurrent replacement.
      if (await checkCallback(did)) return
      // When OAuth refresh detects a revoked grant, end every web session
      // for that DID. A later sign-in must not revive an old cookie.
      const use = usage.getStore()
      if (use?.did !== did || !use.revision) return
      const deleted = await accountTransaction(db, did, async () => {
        const current = await store.get(did)
        if (!current || revision(current) !== use.revision) return false
        await revokeBrowsers(db, did)
        await store.del(did)
        return true
      })
      if (deleted) forgetCheck(db, did)
    },
  }
}

async function signingKey(db: Store) {
  const key = await db.transaction(async () => {
    const current = await db.get(keys.oauthSigningKey)
    if (current) return current
    if (await db.hasRecords()) throw new Error('Existing database is missing its OAuth signing key')
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const jwk = {
      ...privateKey.export({ format: 'jwk' }),
      kid: 'sync-1',
      key_ops: ['sign'],
      alg: 'ES256',
    }
    await db.set(keys.oauthSigningKey, jwk, 'permanent')
    return jwk
  }, keys.oauthSigningKey)
  return JoseKey.fromJWK(key)
}

export async function oauthClient(
  db: Store,
  origin: string,
  scope: string,
): Promise<NodeOAuthClient> {
  const key = await signingKey(db)
  return new OAuthClient({
    fetch: oauthFetch,
    requestLock: (key, fn) => oauthLock(db, key, fn),
    keyset: [key],
    clientMetadata: {
      client_id: origin + '/client-metadata.json',
      client_uri: origin,
      client_name: 'AT Fire Sync',
      redirect_uris: [origin + '/callback'],
      scope,
      application_type: 'web',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      dpop_bound_access_tokens: true,
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: 'ES256',
      jwks_uri: origin + '/jwks.json',
    },
    stateStore: {
      ...db.adapter(keys.state.prefix, 600),
      // The SDK calls get then del. Consume on read to prevent parallel replay.
      get: (state) => db.consume(keys.state(state)),
    },
    sessionStore: grantStore(db),
  })
}
