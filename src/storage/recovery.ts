import { check, hash } from '../core/shared.ts'
import type { Call } from './remote.ts'
import { object } from './snapshot.ts'
import { collection, personal, ref } from './spaces.ts'

const rkey = 'generation'

export async function verifyGeneration(
  call: Call,
  did: string,
  kid: string,
  proof: string,
  backup?: { rkey: string; value: Record<string, unknown> },
) {
  const created = await personal(call, did, true)

  const repo = { space: ref(did), repo: did }
  // Neither the browser's proof nor an instance's session secret belongs in the Space.
  const digest = hash(JSON.stringify(['AT Firefox generation v1', did, kid, proof]))
  async function get(rkey: string) {
    const record = await call('getRecord', { ...repo, collection, rkey }, 'RecordNotFound')
    if (record === null) return null
    check(object(record?.value), 503)
    return record.value
  }
  async function matches() {
    const value = await get(rkey)
    if (value === null) return false
    check(
      value.$type === collection &&
        value.version === 1 &&
        typeof value.digest === 'string' &&
        /^[\w-]{43}$/.test(value.digest),
      503,
    )
    check(value.digest === digest, 409)
    const key = 'head-' + hash(kid)
    if (!(await get(key))) check(!(await get(`${key}-1`)), 503)
    return true
  }

  if (!created) {
    if (await matches()) return
    // Only an empty collection can be initialized. A concurrent setup may
    // have published its marker between the first read and the listing.
    const page = await call('listRecords', { ...repo, collection, limit: 1, excludeValues: true })
    check(Array.isArray(page?.records), 503)
    if (page.records.length || page.cursor !== undefined) {
      check(await matches(), 409)
      return
    }
  }

  const value = { $type: collection, version: 1, digest }
  const write = { $type: 'com.atproto.space.applyWrites#create', collection, rkey, value }
  try {
    // First setup must never commit a generation without its only unlock method.
    const writes = backup ? [write, { ...write, ...backup }] : [write]
    await call('applyWrites', { ...repo, writes })
  } catch (error) {
    // A concurrent setup or a lost commit response can both leave a valid marker.
    if (!(await matches())) throw error
  }
}
