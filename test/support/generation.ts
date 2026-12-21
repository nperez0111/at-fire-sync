import { hash } from '../../src/core/crypto.ts'
import { generationDigest } from '../../src/space/generation.ts'
import { collection } from '../../src/space/personal.ts'
import { initialWrites } from '../../src/space/publication.ts'

export function initialized(did: string, kid: string) {
  const records = new Map<string, any>([['generation', marker(did, kid)]])
  for (const { rkey, value } of initialWrites(kid)) records.set(rkey, { value })
  return records
}

export function marker(did: string, kid: string, proof = hash('proof')) {
  return { value: { $type: collection, version: 1, digest: generationDigest(did, kid, proof) } }
}
