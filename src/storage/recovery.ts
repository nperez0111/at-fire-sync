import { check, hash } from '../core/shared.ts'
import type { Call } from './remote.ts'
import { object } from './snapshot.ts'
import { collection, personal, readSnapshot, ref } from './spaces.ts'

const rkey = 'generation'

export async function verifyGeneration(
  call: Call,
  did: string,
  kid: string,
  proof: string,
  locallyVerified = false,
  backup?: { rkey: string; value: Record<string, unknown> },
) {
  let created = false
  await personal(
    async (op, data, missing) => {
      const result = await call(op, data, missing)
      if (op === 'createSpace') created = true
      return result
    },
    did,
    true,
  )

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
    return true
  }

  if (!created) {
    const key = 'head-' + hash(kid)
    if (await matches()) {
      if (!(await get(key))) check(!(await get(`${key}-1`)), 503)
      return
    }
    // A legacy head is keyed by the fingerprint. Its absence alone cannot
    // distinguish an unused Space from a mistyped key.
    const { head } = await readSnapshot(get, key)
    if (!head) {
      const page = await call('listRecords', {
        ...repo,
        collection,
        limit: locallyVerified ? 1000 : 1,
        excludeValues: true,
      })
      check(Array.isArray(page?.records), 503)
      // Only a trusted local binding can recover an interrupted legacy first
      // upload. Never infer the correct generation from anonymous chunks alone.
      const onlyOrphans =
        locallyVerified &&
        !page.cursor &&
        page.records.every((row: { rkey?: string }) =>
          /^[a-f0-9]{64}-\d{1,2}$/.test(row?.rkey ?? ''),
        )
      if (!onlyOrphans && (page.records.length || page.cursor)) {
        check(await matches(), 409)
        return
      }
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
