import { isDeepStrictEqual as same } from 'node:util'
import { hash, random } from '../src/core/crypto.ts'
import { check } from '../src/core/validation.ts'
import type { Store } from '../src/core/store.ts'
import type { Link } from '../src/firefox/link.ts'
import type { Call } from '../src/space/remote.ts'
import { collection, ref } from '../src/space/personal.ts'
import { requireGeneration } from '../src/space/generation.ts'
import { encode, restore, manifestBytes } from '../src/space/manifest.ts'
import { planReset } from '../src/space/reset.ts'
import { readSnapshot } from '../src/space/publish.ts'
import { restore as legacy } from './format-two.ts'

type Head = {
  $type: string
  format: number
  version: number
  prefix: string
  manifest: string
  digest: string
}
type Journal = {
  source: Head
  target: Head
  uploads: string[]
  retired: string[]
  verified?: boolean
}

// Offline only. Keep the existing identity, generation, grants and passkeys.
export async function convert(
  db: Store,
  call: Call,
  { did, kid, generation }: Pick<Link, 'did' | 'kid' | 'generation'>,
  mode: 'check' | 'apply' | 'cleanup' | 'rollback',
  report?: (metrics: Record<string, number>) => void,
) {
  const repo = { space: ref(did), repo: did }
  const key = 'head-' + hash(kid)
  const prefix = 'chunk-' + hash(kid) + '-'
  const journal = 'convert3:' + hash(JSON.stringify([did, generation]))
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
  async function retire(ids: string[], refs: Map<string, string>) {
    const active = new Set(refs.values())
    check(
      ids.every((id) => !active.has(id)),
      409,
    )
    // Keep the journal intact until all batches finish. A lost delete response
    // can then be retried without trying to remove already missing records.
    const remaining = []
    for (let i = 0; i < ids.length; i += 6) {
      const batch = ids.slice(i, i + 6)
      const present = await Promise.all(batch.map(chunk))
      for (const [j, id] of batch.entries())
        if (present[j]) remaining.push(write('delete', prefix + id))
      if (remaining.length >= 80) await apply(remaining.splice(0, 80))
    }
    if (remaining.length) await apply(remaining)
    await db.del(journal)
  }
  await requireGeneration(call, did, generation)
  const head: Head | null = await get(key)
  let plan: Journal | undefined = await db.get(journal)
  if (!head) {
    check(!plan && !(await get(key + '-1')), 503)
    return 'empty'
  }
  check((await get(`${key}-${head.version}`))?.version === head.version, 409)
  if (mode === 'rollback') {
    if (!plan) {
      check(head.format === 2, 409)
      return 'unchanged'
    }
    // If publication timed out with the old head still visible, consume its
    // intended guard so a late commit cannot win after rollback.
    const fenced = { ...plan.source, version: plan.target.version, prefix: plan.target.prefix }
    const previous =
      same(head, plan.source) || same(head, fenced)
        ? fenced
        : { ...fenced, version: plan.target.version + 1 }
    check(Number.isSafeInteger(previous.version), 409)
    if (!same(head, previous)) {
      // Never undo even one subsequent Sync write. Verify every source chunk
      // is still available before returning the head to the old format.
      check(same(head, plan.target) || same(head, plan.source), 409)
      await legacy(previous.manifest, previous.digest, chunk)
      await requireGeneration(call, did, generation)
      await apply([
        write('create', `${key}-${previous.version}`, { version: previous.version }),
        write('update', key, previous),
      ])
      check(same(await get(key), previous), 503)
    }
    const restored = await legacy(previous.manifest, previous.digest, chunk)
    await retire(plan.uploads, restored.refs)
    return 'rolled-back'
  }
  if (head.format === 3) {
    const current = await readSnapshot(get, key)
    check(same(head, current.head), 409)
    if (!plan) return 'current'
    if (!plan.verified) {
      check(same(head, plan.target), 409)
      const old = await legacy(plan.source.manifest, plan.source.digest, chunk)
      check(same(old.state, current.state), 503)
      if (mode === 'check') return 'pending-verification'
      if (mode === 'apply') await db.set(journal, { ...plan, verified: true }, 'permanent')
    }
    if (mode !== 'cleanup') return 'verified'
    check(plan.verified && head.version >= plan.target.version, 409)
    await retire(plan.retired, current.refs)
    return 'cleaned'
  }
  check(
    mode !== 'cleanup' &&
      head.format === 2 &&
      Number.isSafeInteger(head.version + 1) &&
      Number.isSafeInteger(head.version) &&
      head.version > 0 &&
      /^[a-f0-9]{64}$/.test(head.prefix),
    409,
  )
  const old = await legacy(head.manifest, head.digest, chunk)
  const { data, added } = encode(old.state, new Map())
  const local = await restore(data, hash(data), async (id) => ({ content: added.get(id) }))
  check(same(old.state, local.state), 503)
  // Use the same non-mutating inventory as reset. Reserve a guard for the
  // publication and one for rollback, including during interrupted staging.
  const { records } = await planReset(call, did)
  const uploads = plan?.uploads ?? [...added.keys()]
  const missing = uploads.filter((id) => !records.has(prefix + id))
  const byDigest = new Map([...added].map(([id, content]) => [id.slice(0, 43), content]))
  const stagingBytes = missing.reduce((sum, id) => {
    const content = byDigest.get(id.slice(0, 43))
    check(content, 503)
    return sum + Buffer.byteLength(content)
  }, 0)
  const headroom = 100_000 - records.size - missing.length - 2
  report?.({
    records: records.size,
    headroom,
    sourceBytes: old.bytes,
    stagingBytes,
    stagedChunks: missing.length,
    writeBatches: Math.ceil(missing.length / 14) + 1,
    manifestBytes: data.length,
    manifestFree: manifestBytes - data.length,
  })
  check(headroom >= 0 && records.has(key) && records.has('generation'), 413)
  const resume = !!plan
  if (plan) check(same(head, plan.source) && !plan.verified, 409)
  else {
    plan = {
      source: head,
      target: {
        $type: collection,
        format: 3,
        version: head.version + 1,
        prefix: random(),
        manifest: data,
        digest: hash(data),
      },
      uploads,
      retired: [...old.refs.values()],
    }
    if (mode === 'apply') check(await db.claim(journal, plan, 'permanent'), 409)
  }
  if (mode === 'check') return resume ? 'pending' : 'ready'
  const batch = []
  for (const id of plan.uploads) {
    const content = byDigest.get(id.slice(0, 43))
    check(content, 503)
    const existing = resume && (await chunk(id))
    if (existing) check(existing.content === content, 409)
    else batch.push(write('create', prefix + id, { content }))
    if (batch.length === 14) await apply(batch.splice(0))
  }
  if (batch.length) await apply(batch)
  const { target } = plan
  const staged = await restore(target.manifest, target.digest, chunk)
  check(same(old.state, staged.state), 503)
  await requireGeneration(call, did, generation)
  check(same(await get(key), head), 409)
  // An ambiguous result is resolved by re-running apply with the same journal.
  await apply([
    write('create', `${key}-${target.version}`, { version: target.version }),
    write('update', key, target),
  ])
  const committed = await readSnapshot(get, key)
  check(same(committed.head, target) && same(committed.state, old.state), 503)
  await db.set(journal, { ...plan, verified: true }, 'permanent')
  return 'converted'
}
