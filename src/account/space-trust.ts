import * as v from 'valibot'
import { hash } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { check, Failure, json, parse } from '../core/validation.ts'
import { base64url32, keyId } from '../firefox/identity.ts'
import type { RequestContext } from '../http/context.ts'
import { verifySpaceOwner } from '../space/overview.ts'
import { ref, SpaceFailure } from '../space/personal.ts'
import { ProviderFailure } from '../space/remote.ts'
import { checkCurrent, checkPage, continuityBinding } from './page-binding.ts'
import { readAccountSpace } from './space-read.ts'

const request = v.pipe(json, v.strictObject({ keyId, trustBinding: v.optional(base64url32) }))

// This only scopes a browser's encrypted copy. Reading or modifying Sync
// records still requires the separate proof-checked browserRecords flow.
export async function spaceTrust(context: RequestContext) {
  const { did, browser } = await checkPage(context)
  check(context.req.headers['content-type'] === 'application/json' && !context.url.search)
  const { keyId: kid, trustBinding: expected } = parse(request, context.body)
  const scope = [
    'trusted Space unlock v1',
    context.origin,
    did,
    await continuityBinding(context),
    ref(did),
    hash(kid),
  ]
  const binding = (digest: string) => hash(JSON.stringify([...scope, digest]))
  try {
    const generation = await readAccountSpace(context, did, browser, undefined, (call) =>
      verifySpaceOwner(
        call,
        did,
        kid,
        (digest) => expected === undefined || expected === binding(digest),
      ),
    )
    return { trustBinding: binding(generation) }
  } catch (error) {
    // A provider refresh can revoke the session even when the lookup fails.
    checkCurrent((await context.db.get(keys.browser(browser))) === did)
    if (error instanceof ProviderFailure && error.reason === 'authorization') throw new Failure(403)
    // Reserve conflict for a confirmed reset or changed generation. A reader
    // upgrade or a transient publication race must not erase a saved unlock.
    if (error instanceof SpaceFailure || (error instanceof Failure && error.status === 403))
      throw error
    throw new Failure(503)
  }
}
