import { hash } from '../src/core/crypto.ts'
import { generationDigest } from '../src/space/generation.ts'
import { collection } from '../src/space/personal.ts'

export function marker(did: string, kid: string, proof = hash('proof')) {
  return { value: { $type: collection, version: 1, digest: generationDigest(did, kid, proof) } }
}
