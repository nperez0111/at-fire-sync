import { isDeepStrictEqual as same } from 'node:util'
import * as v from 'valibot'
import { hash, random } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { check } from '../src/core/validation.ts'
import type { Store } from '../src/core/store.ts'
import { keyId, base64url32 } from '../src/firefox/identity.ts'
import type { Link } from '../src/firefox/link.ts'
import type { Call } from '../src/space/remote.ts'
import { collection, ref } from '../src/space/personal.ts'
import { requireGeneration } from '../src/space/generation.ts'
import { openPasskeys } from '../src/space/passkeys.ts'
import { buildSnapshot, verifySnapshot, manifestBytes } from '../src/space/manifest.ts'
import { planReset } from '../src/space/reset.ts'
import { Chunks } from '../src/space/chunks.ts'
import { restore as legacy } from './format-two.ts'

type Head = {
  $type: string
  format: number
  version: number
  prefix: string
  manifest: string
  digest: string
}
type Identity = Pick<Link, 'did' | 'kid' | 'generation'> & { origin?: string }
type Mode = 'check' | 'apply' | 'cleanup' | 'rollback'
type Report = (metrics: Record<string, number>) => void
type Recovery = Identity & { origin: string }
type Journal = {
  recovery?: Recovery
  source: Head
  target: Head
  uploads: string[]
  retired: string[]
  seed: string
  phase: 'staging' | 'publish-intent' | 'verified' | 'cleaning' | 'discarding' | 'rolling-back'
}
type MarkerJournal = {
  recovery?: Recovery
  source: null
  target: Head
  seed: string
  passkey: string | null
  phase: 'staging' | 'publish-intent' | 'verified' | 'rolling-back'
}

// Both records use private, immutable chunk keys. Publication and cancellation
// compete to delete the same ticket. Keep the larger reserve until cleanup so
// an atomic rollback can replace even a small target with a full legacy head.
function reservations(seed: string) {
  let i = 0
  const chunks = new Chunks(
    async () => null,
    undefined,
    () => hash(`${seed}:reserve:${i++}`).slice(0, 22),
  )
  const ticket = chunks.put(Buffer.from(hash(`${seed}:ticket`)))
  const reserve = chunks.put(Buffer.alloc(48000, hash(`${seed}:padding`)))
  return { ticket, reserve, entries: chunks.added }
}

const recoveryKey = (did: string) => 'convert3:recover:' + hash(did)
const linkedKey = ({ did, generation }: Identity) =>
  'convert3:' + hash(JSON.stringify([did, generation]))

// Only /finish can supply a new identity. A started conversion carries its own
// binding so neither a TTL nor an ambiguous publication loses the retry path.
export async function recover(
  db: Store,
  call: Call,
  did: string,
  origin: string,
  mode: Mode,
  report?: Report,
) {
  check(/^did:[a-z0-9]+:[\w.:%-]+$/.test(did))
  check(!(await db.get(keys.link(did))) && !(await db.get(keys.resetPending(did))), 409)
  check(await db.get(keys.at(did)), 401)
  const plan: Journal | MarkerJournal | undefined = await db.get(recoveryKey(did))
  const hint = await db.get('recover2:' + did)
  const identity = plan ? plan.recovery : hint
  check(
    identity?.did === did &&
      identity.origin === origin &&
      v.is(keyId, identity.kid) &&
      v.is(base64url32, identity.generation),
    409,
  )
  const recovery = { did, origin, kid: identity.kid, generation: identity.generation }
  check(!hint || same(hint, recovery), 409)
  check(!(await db.get(linkedKey(recovery))), 409)
  return run(db, call, recovery, mode, report, recovery)
}

// One offline operator, one durable Store and pinned codec throughout a run.
// Assumes consistent reads and atomic applyWrites with create/delete conflicts.
// A provider refusing even net-shrinking writes must be retried after quota
// relief; never drop the journal or guess whether its last request landed.
export async function convert(
  db: Store,
  call: Call,
  identity: Identity,
  mode: Mode,
  report?: Report,
) {
  check(!(await db.get(recoveryKey(identity.did))), 409)
  return run(db, call, identity, mode, report)
}

async function run(
  db: Store,
  call: Call,
  { did, kid, generation, origin }: Identity,
  mode: Mode,
  report?: Report,
  recovery?: Recovery,
) {
  const repo = { space: ref(did), repo: did }
  const key = 'head-' + hash(kid)
  const prefix = 'chunk-' + hash(kid) + '-'
  const journal = recovery ? recoveryKey(did) : linkedKey({ did, kid, generation })
  const get = async (rkey: string) => {
    const record = await call('getRecord', { ...repo, collection, rkey }, 'RecordNotFound')
    if (record === null) return null
    check(record?.value?.$type === collection, 503)
    return record.value
  }
  const chunk = (id: string) => get(prefix + id)
  const write = (op: string, rkey: string, value?: object) => ({
    $type: 'com.atproto.space.applyWrites#' + op,
    collection,
    rkey,
    ...(value && { value: { $type: collection, ...value } }),
  })
  const apply = (writes: ReturnType<typeof write>[]) => call('applyWrites', { ...repo, writes })
  const guard = (h: Head) => `guard-${hash(kid)}-${h.prefix}`
  const fence = (h: Head) => `${key}-${h.version}`
  const sentinel = key + '-1'
  async function start(initial: Journal | MarkerJournal) {
    await db.transaction(async () => {
      if (recovery) check(same(await db.consume('recover2:' + did), recovery), 409)
      check(await db.claim(journal, initial, 'permanent'), 409)
    })
  }
  async function assertLive(expected: Head) {
    await requireGeneration(call, did, generation)
    check(same(await get(key), expected), 409)
    const marker = expected.format === 2 ? fence(expected) : guard(expected)
    check((await get(marker))?.version === expected.version, 409)
    if (expected.format === 3) check((await get(sentinel))?.version === 1, 409)
  }
  async function save(plan: Journal, phase: Journal['phase']) {
    await db.set(journal, { ...plan, phase }, 'permanent')
  }
  async function retire(ids: string[], active: Set<string>, live: Head) {
    check(
      ids.every((id) => !active.has(id)),
      409,
    )
    // Never delete by prefix. Check the digest in the appropriate codec, and
    // retry lost replies by skipping only confirmed RecordNotFound responses.
    const pending: ReturnType<typeof write>[] = []
    async function flush() {
      await assertLive(live)
      await apply(pending.splice(0, 80))
    }
    for (let i = 0; i < ids.length; i += 6) {
      const batch = ids.slice(i, i + 6)
      const present = await Promise.all(batch.map(chunk))
      for (const [j, id] of batch.entries()) {
        const value = present[j]
        if (!value) continue
        if (live.format === 3) check(hash(value.content) === id.slice(0, 43), 409)
        else await new Chunks(async () => value).get(id)
        pending.push(write('delete', prefix + id))
      }
      if (pending.length >= 80) await flush()
    }
    if (pending.length) await flush()
    await assertLive(live)
    await db.del(journal)
  }
  // Old accounts could complete setup before their first Sync write.
  // A missing head is safe to initialize only with a complete allowlisted
  // inventory. A journal may additionally own a ticket OR the exact new trio.
  async function initializeMarker(head: Head | null, plan?: MarkerJournal) {
    const seed = plan?.seed ?? random()
    const { ticket, entries } = reservations(seed)
    const token = prefix + ticket
    const content = entries.get(ticket)
    const empty = { modified: 0, collections: {} }
    const { data, digest, added } = await buildSnapshot(empty)
    check(!added.size, 503)
    const target: Head = {
      $type: collection,
      format: 3,
      version: 1,
      prefix: plan?.target.prefix ?? random(),
      manifest: data,
      digest,
    }
    check(!plan || same(target, plan.target), 409)
    const trio = [key, sentinel, guard(target)]
    const passkey = origin ? 'passkey-' + hash(origin) : null
    async function inspect(published: boolean, allowTicket: boolean) {
      const listing = await planReset(call, did)
      try {
        const { records } = listing
        const backup = passkey && records.has(passkey) ? records.get(passkey)! : null
        const staged = allowTicket && records.has(token)
        const allowed = ['generation', ...(published ? trio : []), ...(staged ? [token] : [])]
        if (backup && passkey) allowed.push(passkey)
        check(records.size === allowed.length && allowed.every((k) => records.has(k)), 409)
        check(!plan || backup === plan.passkey, 409)
        check(
          same(await get('generation'), { $type: collection, version: 1, digest: generation }),
          409,
        )
        if (origin)
          check(!!(await openPasskeys(call, did, origin)).entries.length === !!backup, 409)
        if (staged) check(same(await get(token), { $type: collection, content }), 409)
        if (published) {
          await assertLive(target)
          for (const id of [sentinel, guard(target)])
            check(same(await get(id), { $type: collection, version: 1 }), 409)
          const current = await verifySnapshot(target, chunk)
          check(!current.refs.size && same(current.state, empty), 503)
        } else {
          check(!(await get(key)) && !(await get(sentinel)), 409)
        }
        return { backup, staged, count: records.size }
      } finally {
        listing.close()
      }
    }
    check(!head || (plan && plan.phase !== 'staging' && same(head, target)), 409)
    const { backup, staged, count } = await inspect(!!head, !!plan && !head)
    const initial: MarkerJournal = plan ?? {
      recovery,
      source: null,
      target,
      seed,
      passkey: backup,
      phase: 'staging',
    }
    const transition = (phase: MarkerJournal['phase']) =>
      db.set(journal, { ...initial, phase }, 'permanent')
    if (!head && plan?.phase === 'publish-intent') check(staged, 409)
    if (plan?.phase === 'verified') check(head, 409)
    if (mode === 'rollback') {
      if (!plan) return 'unchanged'
      await transition('rolling-back')
      if (head) await apply(trio.map((k) => write('delete', k)))
      else if (staged) await apply([write('delete', token)])
      await inspect(false, false)
      await db.del(journal)
      return 'rolled-back'
    }
    if (plan?.phase === 'rolling-back') {
      check(mode === 'check', 409)
      return 'pending'
    }
    if (head) {
      if (mode === 'cleanup') {
        check(plan?.phase === 'verified', 409)
        await db.del(journal)
        return 'cleaned'
      }
      if (plan?.phase === 'verified') return 'verified'
      if (mode === 'check') return 'pending-verification'
      await transition('verified')
      return 'verified'
    }
    check(mode !== 'cleanup', 409)
    report?.({
      records: count,
      sourceBytes: 0,
      stagingBytes: staged ? 0 : content!.length,
      stagedChunks: staged ? 0 : 1,
      writeBatches: staged ? 1 : 2,
      manifestBytes: data.length,
      manifestFree: manifestBytes - data.length,
    })
    if (mode === 'check') return plan ? 'pending' : 'ready'
    if (!plan) await start(initial)
    // A delayed create-only publication could otherwise resurrect the head
    // after rollback. Both cancellation and publication consume this ticket.
    if (!staged) await apply([write('create', token, { content })])
    const checked = await inspect(false, true)
    check(checked.staged && checked.backup === backup, 409)
    await transition('publish-intent')
    await apply([
      write('delete', token),
      write('create', sentinel, { version: 1 }),
      write('create', guard(target), { version: 1 }),
      write('create', key, target),
    ])
    check((await inspect(true, false)).backup === backup, 409)
    await transition('verified')
    return 'converted'
  }
  await requireGeneration(call, did, generation)
  const head: Head | null = await get(key)
  const plan: Journal | MarkerJournal | undefined = await db.get(journal)
  if (plan) check(same(plan.recovery, recovery), 409)
  if (recovery) {
    check(plan || head === null || head.format === 2, 409)
    check(plan || mode === 'check' || mode === 'apply', 409)
  }
  if (plan?.source === null) return initializeMarker(head, plan)
  if (!head) {
    check(!plan, 409)
    return initializeMarker(null)
  }
  check(
    (head.format === 2 || head.format === 3) &&
      Number.isSafeInteger(head.version) &&
      head.version > 0 &&
      /^[a-f0-9]{64}$/.test(head.prefix) &&
      !('count' in head),
    409,
  )
  await assertLive(head)
  if (plan) check(/^[a-f0-9]{64}$/.test(plan.seed) && plan.phase, 409)
  if (mode === 'rollback') {
    if (!plan) {
      check(head.format === 2, 409)
      return 'unchanged'
    }
    const { source, target, phase } = plan
    check(phase !== 'cleaning', 409)
    const discard = phase === 'staging' || phase === 'discarding'
    const cancelled = { ...source, version: target.version }
    const restored = { ...source, version: target.version + 1 }
    const published = same(head, target)
    const previous = discard ? source : published || same(head, restored) ? restored : cancelled
    check(
      same(head, source) ||
        (!discard && published) ||
        (phase === 'rolling-back' && same(head, previous)),
      409,
    )
    check(phase !== 'verified' || published, 409)
    const old = await legacy(source.manifest, source.digest, chunk)
    const active = new Set(old.refs.values())
    const { ticket, reserve, entries } = reservations(plan.seed)
    const uploads = [...plan.uploads, ticket, reserve]
    check(
      uploads.every((id) => !active.has(id)),
      409,
    )
    await assertLive(head)
    // Persist the direction before any ambiguous operation. Never resume apply
    // or start cleanup while a delayed cancellation/rollback could still win.
    await save(plan, discard ? 'discarding' : 'rolling-back')
    if (!same(head, previous)) {
      check((await chunk(reserve))?.content === entries.get(reserve), 409)
      if (!published) check((await chunk(ticket))?.content === entries.get(ticket), 409)
      else check((await get(fence(target)))?.version === target.version, 409)
      await assertLive(head)
      await apply([
        write('delete', published ? guard(target) : prefix + ticket),
        write('delete', prefix + reserve),
        write('create', fence(previous), { version: previous.version }),
        write('update', key, previous),
      ])
      await assertLive(previous)
      await legacy(previous.manifest, previous.digest, chunk)
    }
    // Pre-intent rollback reaches here without any storage-growing write.
    await retire(uploads, active, previous)
    return 'rolled-back'
  }
  if (plan?.phase === 'discarding' || plan?.phase === 'rolling-back') {
    check(mode === 'check', 409)
    return 'pending'
  }
  if (head.format === 3) {
    if (plan) {
      check(same(head, plan.target) && plan.phase !== 'staging', 409)
      check((await get(fence(head)))?.version === head.version, 409)
    }
    const current = await verifySnapshot(head, chunk)
    await assertLive(head)
    if (!plan) return 'current'
    if (plan.phase === 'publish-intent') {
      check(mode !== 'cleanup', 409)
      const old = await legacy(plan.source.manifest, plan.source.digest, chunk)
      check(same(old.state, current.state), 503)
      if (mode === 'check') return 'pending-verification'
      await save(plan, 'verified')
      return 'verified'
    }
    if (mode !== 'cleanup') {
      if (plan.phase === 'verified') return 'verified'
      check(mode === 'check' && plan.phase === 'cleaning', 409)
      return 'pending'
    }
    check(plan.phase === 'verified' || plan.phase === 'cleaning', 409)
    const { reserve, entries } = reservations(plan.seed)
    check(!current.refs.has(reserve), 409)
    const held = await chunk(reserve)
    check(held ? held.content === entries.get(reserve) : plan.phase === 'cleaning', 409)
    await assertLive(head)
    await save(plan, 'cleaning')
    if (held) await apply([write('delete', prefix + reserve)])
    await retire(plan.retired, current.refs, head)
    return 'cleaned'
  }
  check(mode !== 'cleanup' && Number.isSafeInteger(head.version + 2), 409)
  if (plan)
    check(
      same(head, plan.source) && (plan.phase === 'staging' || plan.phase === 'publish-intent'),
      409,
    )
  const old = await legacy(head.manifest, head.digest, chunk)
  const seed = plan?.seed ?? random()
  let sequence = 0
  const { data, digest, added } = await buildSnapshot(old.state, () =>
    hash(`${seed}:${sequence++}`).slice(0, 22),
  )
  const target = {
    $type: collection,
    format: 3,
    version: head.version + 1,
    prefix: plan?.target.prefix ?? random(),
    manifest: data,
    digest,
  }
  const local = await verifySnapshot(target, async (id) => ({ content: added.get(id) }))
  check(same(old.state, local.state) && same(local.refs, new Set(added.keys())), 503)
  const uploads = [...added.keys()]
  const retired = [...old.refs.values()]
  if (plan)
    check(
      same(target, plan.target) && same(uploads, plan.uploads) && same(retired, plan.retired),
      409,
    )
  const { ticket, entries } = reservations(seed)
  const staging = new Map([...added, ...entries])
  check(staging.size === added.size + entries.size && retired.every((id) => !staging.has(id)), 409)
  const inventory = await planReset(call, did)
  const { records } = inventory
  const missing = []
  let stagingBytes = 0
  let initialize: boolean
  try {
    check(
      records.has(key) &&
        records.has('generation') &&
        records.has(fence(head)) &&
        !records.has(fence(target)) &&
        !records.has(guard(target)) &&
        !records.has(`${key}-${target.version + 1}`),
      409,
    )
    initialize = !records.has(sentinel)
    if (!initialize) check((await get(sentinel))?.version === 1, 409)
    for (const [id, content] of staging) {
      if (records.has(prefix + id)) {
        check(plan && (await chunk(id))?.content === content, 409)
      } else {
        check(plan?.phase !== 'publish-intent', 409)
        missing.push(write('create', prefix + id, { content }))
        stagingBytes += Buffer.byteLength(content)
      }
    }
  } finally {
    inventory.close()
  }
  const size = Buffer.byteLength(data)
  report?.({
    records: records.size,
    sourceBytes: old.bytes,
    stagingBytes,
    stagedChunks: missing.length,
    writeBatches: Math.ceil(missing.length / 14) + 1,
    manifestBytes: size,
    manifestFree: manifestBytes - size,
  })
  if (mode === 'check') return plan ? 'pending' : 'ready'
  const initial: Journal = plan ?? {
    recovery,
    source: head,
    target,
    uploads,
    retired,
    seed,
    phase: 'staging',
  }
  if (!plan) await start(initial)
  for (let i = 0; i < missing.length; i += 14) await apply(missing.slice(i, i + 14))
  const staged = await verifySnapshot(target, chunk)
  check(same(old.state, staged.state) && same(staged.refs, local.refs), 503)
  for (const [id, content] of entries) check((await chunk(id))?.content === content, 503)
  await assertLive(head)
  await save(initial, 'publish-intent')
  await apply([
    write('delete', prefix + ticket),
    write('create', fence(target), { version: target.version }),
    write('create', guard(target), { version: target.version }),
    ...(initialize ? [write('create', sentinel, { version: 1 })] : []),
    write('update', key, target),
  ])
  await assertLive(target)
  check((await get(fence(target)))?.version === target.version, 503)
  const committed = await verifySnapshot(target, chunk)
  check(same(committed.state, old.state) && same(committed.refs, local.refs), 503)
  await assertLive(target)
  await save(initial, 'verified')
  return 'converted'
}
