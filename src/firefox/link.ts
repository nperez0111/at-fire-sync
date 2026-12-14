import { check, hash, https, random, type Store } from '../core/shared.ts'
import { validKey } from './identity.ts'

export function createLink(db: Store, did: string, origin: string, kid: string, proof: string) {
  check(validKey(kid) && typeof proof === 'string' && /^[\w-]{43}$/.test(proof))
  const link = { did, origin: https(origin), kid, secret: random(), proof: hash(proof) }
  db.set('link:' + did, link)
  return link
}

export type Link = ReturnType<typeof createLink>
