import * as v from 'valibot'
import { check, jsonObject, RecoveryKeyMismatch } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import type { Call } from './remote.ts'
import { collection, personal, ref, isPersonal } from './personal.ts'
import { checkFormat, UnsupportedFormat } from './format.ts'
import { initialWrites } from './publication.ts'

const rkey = 'generation'
export const marker = v.object({
  $type: v.literal(collection),
  version: v.literal(1),
  digest: v.pipe(v.string(), v.regex(/^[\w-]{43}$/)),
  prefix: v.optional(v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))),
})

// Neither the browser's proof nor an instance's session secret belongs in the Space.
export function generationDigest(did: string, kid: string, proof: string) {
  return hash(JSON.stringify(['AT Firefox generation v1', did, kid, proof]))
}

async function get(call: Call, did: string, rkey: string) {
  const repo = { space: ref(did), repo: did }
  const record = await call('getRecord', { ...repo, collection, rkey }, 'RecordNotFound')
  if (record === null) return null
  check(v.is(jsonObject, record?.value), 503)
  return record.value
}

async function matchesMarker(call: Call, did: string, digest: string, initializing = false) {
  const value = await get(call, did, rkey)
  if (value === null) return false
  check(v.is(marker, value), 503)
  check(!value.prefix, 409)
  if (initializing && value.digest !== digest) throw new RecoveryKeyMismatch()
  check(value.digest === digest, 409)
  return true
}

export async function requireGeneration(call: Call, did: string, digest: string) {
  const [, matches] = await Promise.all([personal(call, did), matchesMarker(call, did, digest)])
  check(matches, 409)
}

export async function verifyGeneration(
  call: Call,
  did: string,
  kid: string,
  proof: string,
  mode: 'initialize' | 'existing',
) {
  let created = false
  if (mode === 'initialize') created = await personal(call, did, true)
  else {
    const space = await call('getSpace', { space: ref(did) }, 'SpaceNotFound')
    check(space, 409)
    check(isPersonal(space, did), 403)
  }

  const repo = { space: ref(did), repo: did }
  const digest = generationDigest(did, kid, proof)
  async function matches() {
    if (!(await matchesMarker(call, did, digest, mode === 'initialize'))) return false
    const key = 'head-' + hash(kid)
    const head = await get(call, did, key)
    if (!head) {
      // Format 2 could create a marker before its first publication. Only
      // that verified legacy case is eligible for the offline recovery hint.
      check(!(await get(call, did, `${key}-1`)), 503)
      throw new UnsupportedFormat(2)
    }
    checkFormat(head)
    return { key, head, digest }
  }

  if (!created) {
    const current = await matches()
    if (current) return current
    check(mode === 'initialize', 409)
    // Only an empty collection can be initialized. A concurrent setup may
    // have published its marker between the first read and the listing.
    const page = await call('listRecords', { ...repo, collection, limit: 1, excludeValues: true })
    check(Array.isArray(page?.records), 503)
    if (page.records.length || page.cursor !== undefined) {
      const current = await matches()
      check(current, 409)
      return current
    }
  }

  const value = { $type: collection, version: 1, digest }
  const write = { $type: 'com.atproto.space.applyWrites#create', collection, rkey, value }
  try {
    await call('applyWrites', { ...repo, writes: [write, ...initialWrites(kid)] })
  } catch (error) {
    // A concurrent setup or a lost commit response can both leave a valid marker.
    if (!(await matches())) throw error
  }
}
