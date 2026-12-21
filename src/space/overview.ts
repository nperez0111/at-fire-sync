import { check, Failure, parse } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { marker } from './generation.ts'
import { collection, personal, ref, SpaceFailure } from './personal.ts'
import { readSnapshot } from './publish.ts'
import type { Call } from './remote.ts'
import { SummaryTrace } from './summary-trace.ts'

// The reference PDS lists a collection by descending record URI, with the
// last URI as cursor (actor-store/space/reader.ts, listRecords). All heads
// and guards precede "generation"; chunks follow it. Only use that boundary
// with matching pagination. Otherwise require a complete, bounded listing.
async function discover(call: Call, did: string, trace: SummaryTrace) {
  // Keep the first page small on the reference PDS. Opaque cursors need
  // complete pagination, so request larger names-only continuation pages.
  const space = ref(did)
  const names = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  let previous: string | undefined
  let descending = true
  let soughtSentinel: string | undefined
  let owner: string | undefined
  let guard: string | undefined
  for (let i = 0; i < 4; i++) {
    const limit = i === 0 ? 32 : 1000
    const page = await trace.at('list', () =>
      call('listRecords', {
        repo: did,
        space,
        collection,
        limit,
        excludeValues: true,
        ...(cursor && { cursor }),
      }),
    )
    trace.stage = 'list'
    check(Array.isArray(page?.records) && page.records.length <= limit, 503)
    if (i === 0 && !page.records.length && page.cursor === undefined) return null
    if (soughtSentinel && !names.has(soughtSentinel))
      check(page.records[0]?.rkey === soughtSentinel, 503)
    for (const row of page.records) {
      const key = row?.rkey
      check(row?.collection === collection && typeof key === 'string' && !names.has(key), 503)
      names.add(key)
      if (previous && previous <= key) descending = false
      previous = key
      check(!key.startsWith('reset-'), 503)
      if (!key.startsWith('head-') && !key.startsWith('guard-')) continue
      const match = /^(?:head-([\w-]{43})(?:-[1-9]\d*)?|guard-([\w-]{43})-[a-f0-9]{64})$/.exec(key)
      check(match, 503)
      const candidate = match[1] ?? match[2]
      if (owner && owner !== candidate) {
        trace.stage = 'owner'
        trace.reason = 'ambiguous'
        throw new Failure(503)
      }
      owner = candidate
      if (match[2]) {
        check(!guard, 503)
        guard = key
      }
    }
    cursor = page.cursor
    if (cursor !== undefined) {
      check(typeof cursor === 'string' && cursor && !cursors.has(cursor), 503)
      cursors.add(cursor)
      if (page.records.length !== limit || cursor !== `${space}/${did}/${collection}/${previous}`)
        descending = false
    }
    if (soughtSentinel) check(descending, 503)
    if (cursor !== undefined && (!descending || !names.has('generation'))) {
      if (descending && owner && previous?.startsWith(`head-${owner}-`)) {
        // Fixed-width owners keep all other heads outside this range. In
        // descending URI order -10 is the last numbered guard before -1.
        // Seek exclusively below -10, keeping the sentinel and bare head
        // in the listing. Both are also fetched and verified independently.
        const boundary = `head-${owner}-10`
        if (previous > boundary) {
          soughtSentinel = `head-${owner}-1`
          cursor = `${space}/${did}/${collection}/${boundary}`
          previous = boundary
        }
      }
      continue
    }
    trace.stage = 'owner'
    check(
      names.has('generation') &&
        owner &&
        guard &&
        names.has(`head-${owner}`) &&
        names.has(`head-${owner}-1`),
      503,
    )
    return { owner, guard }
  }
  trace.stage = 'list'
  trace.reason = 'incomplete'
  check(false, 503)
}

class GuardChanged extends Failure {
  constructor(readonly generation: string) {
    super(503)
  }
}

class UninitializedSpace extends Error {}

export async function overviewSummary(
  call: Call,
  did: string,
  link?: { kid: string; generation: string },
  trace = new SummaryTrace(),
) {
  const known = link && { kid: link.kid, matches: (digest: string) => digest === link.generation }
  try {
    return (await verifiedSnapshot(call, did, known, true, trace)).summary
  } catch (error) {
    if (error instanceof UninitializedSpace) return null
    // Another installation may have published between listing and reading.
    // Recheck the entire snapshot once, under the same lock and deadline.
    if (!(error instanceof GuardChanged)) throw error
    trace.retry()
    return (await verifiedSnapshot(call, did, known, true, trace, error.generation)).summary
  }
}

// Trust checks already know the key ID. Validate the manifest without
// traversing the collection directory, expiry indexes or any payloads.
export async function verifySpaceOwner(
  call: Call,
  did: string,
  kid: string,
  matches: (digest: string) => boolean,
) {
  const { generation } = await verifiedSnapshot(call, did, { kid, matches }, false)
  return generation
}

async function verifiedSnapshot(
  call: Call,
  did: string,
  known: { kid: string; matches: (digest: string) => boolean } | undefined,
  totals: boolean,
  trace = new SummaryTrace(),
  retryGeneration?: string,
) {
  trace.stage = 'policy'
  await personal(call, did)
  const repo = { space: ref(did), repo: did, collection }
  async function get(rkey: string) {
    const record = await call('getRecord', { ...repo, rkey }, 'RecordNotFound')
    if (rkey === 'generation' && record === null) return null
    if (rkey.startsWith('guard-') && record === null) return null
    if (record === null) trace.reason = 'missing'
    check(record?.value?.$type === collection, 503)
    return record.value
  }
  function digest(value: unknown) {
    if (value === null) throw new SpaceFailure(409, 'missing_generation')
    const generation = parse(marker, value, 503)
    if (generation.prefix) throw new SpaceFailure(409, 'reset_in_progress')
    return generation.digest
  }
  const [value, location] = await Promise.all([
    trace.at('generation', () => get('generation')),
    known ? { owner: hash(known.kid), guard: undefined } : discover(call, did, trace),
  ])
  trace.stage = 'generation'
  if (!known && !retryGeneration && location === null && value === null) {
    // Discovery and the first marker read run in parallel. Confirm the
    // marker is still absent after the complete, empty first page.
    check((await get('generation')) === null, 503)
    throw new UninitializedSpace()
  }
  const generation = digest(value)
  check(location, 503)
  check(!retryGeneration || retryGeneration === generation, 503)
  if (known && !known.matches(generation)) throw new SpaceFailure(409, 'recovery_key_mismatch')
  const { owner, guard: listedGuard } = location
  const key = `head-${owner}`
  trace.stage = 'head'
  const snapshot = await readSnapshot(get, key, `${repo.space}/${key}/`, undefined, {
    readOnly: true,
    beforeLoad: () => false,
  })
  const { head } = snapshot
  // A listing is only a locator. Reject orphaned heads and reset races.
  const guardKey = `guard-${owner}-${head.prefix}`
  trace.stage = 'guard'
  if (listedGuard && listedGuard !== guardKey) {
    trace.reason = 'changed'
    throw new GuardChanged(generation)
  }
  trace.stage = 'index'
  const summary = totals ? await snapshot.view.summary(false, true) : snapshot.summary
  const [guard, sentinel, current] = await Promise.all([
    trace.at('guard', () => get(guardKey)),
    trace.at('sentinel', () => get(`${key}-1`)),
    trace.at('generation', () => get('generation')),
  ])
  trace.stage = 'generation'
  if (digest(current) !== generation) throw new SpaceFailure(409, 'recovery_key_mismatch')
  trace.stage = 'sentinel'
  check(sentinel.version === 1, 503)
  trace.stage = 'guard'
  if (!guard || guard.version !== head.version) {
    trace.reason = guard ? 'changed' : 'missing'
    throw new GuardChanged(generation)
  }
  return { summary, generation }
}
