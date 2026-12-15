import * as v from 'valibot'
import { check, https, RecoveryKeyMismatch } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { type Store } from '../core/store.ts'
import { generationDigest } from '../space/generation.ts'
import { keyId, base64url32 } from './identity.ts'

function verifier(kid: string, proof: string) {
  check(v.is(keyId, kid) && v.is(base64url32, proof))
  return hash(proof)
}

export async function checkLink(
  db: Store,
  did: string,
  origin: string,
  kid: string,
  proof: string,
) {
  const expected = verifier(kid, proof)
  const old: Link | undefined = await db.get(keys.link(did))
  check(!old || old.origin === origin, 409)
  if (old && (old.proof !== expected || old.kid !== kid)) throw new RecoveryKeyMismatch()
  return old
}

export async function createLink(
  db: Store,
  did: string,
  origin: string,
  kid: string,
  proof: string,
) {
  const link = {
    did,
    origin: https(origin),
    kid,
    secret: random(),
    proof: verifier(kid, proof),
    generation: generationDigest(did, kid, proof),
  }
  await db.set(keys.link(did), link)
  return link
}

export type Link = Awaited<ReturnType<typeof createLink>>
