import { check, https } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { type Store } from '../core/store.ts'
import { generationDigest } from '../space/generation.ts'
import { validKey } from './identity.ts'

function verifier(kid: string, proof: string) {
  check(validKey(kid) && typeof proof === 'string' && /^[\w-]{43}$/.test(proof))
  return hash(proof)
}

export function checkLink(db: Store, did: string, origin: string, kid: string, proof: string) {
  const expected = verifier(kid, proof)
  const old: Link | undefined = db.get('link:' + did)
  check(!old || (old.origin === origin && old.proof === expected && old.kid === kid), 409)
  return old
}

export function createLink(db: Store, did: string, origin: string, kid: string, proof: string) {
  const link = {
    did,
    origin: https(origin),
    kid,
    secret: random(),
    proof: verifier(kid, proof),
    generation: generationDigest(did, kid, proof),
  }
  db.set('link:' + did, link)
  return link
}

export type Link = ReturnType<typeof createLink>
