import * as v from 'valibot'
import { check, jsonObject } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import type { CommitVerification } from '../core/log.ts'
import { timestamp, type Item, type Selection, type Snapshot, type Summary } from './snapshot.ts'
import { IndexedCollection } from './indexed.ts'
import { decodeManifest, Index, manifestBytes } from './manifest.ts'
import { Chunks } from './chunks.ts'
import { checkFormat } from './format.ts'
import type { Call } from './remote.ts'
import { requireGeneration } from './generation.ts'
import { collection, ref, SpaceFailure } from './personal.ts'
import { publish } from './publication.ts'

export { initialWrites } from './publication.ts'

const headSchema = v.object({
  format: v.literal(3),
  version: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  prefix: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
  count: v.optional(v.never()),
  manifest: v.string(),
  digest: v.string(),
})

type SummaryScope = 'full' | 'modified' | 'single' | 'none'

async function single(col: IndexedCollection, name: string, modified: number): Promise<Summary> {
  const stats = await col.stats()
  return { bytes: stats.bytes, collections: { [name]: { modified, ...stats } } }
}

export async function readSnapshot(
  get: (rkey: string) => Promise<any>,
  key: string,
  namespace?: string,
  policy?: Promise<unknown>,
  selection?: Selection,
) {
  const time = selection?.time ?? Date.now() / 1000
  const [, head] = await Promise.all([policy, get(key)])
  // The generation read can precede a reset that removes both head and
  // sentinel. Only generation initialization may create the first revision.
  if (head === null) throw new SpaceFailure(503, 'missing_snapshot')
  check(head, 503)
  checkFormat(head)
  check(v.is(headSchema, head), 503)
  const { version } = head
  let revision = `${version}:${head.prefix}:${head.digest}`
  const prefix = `chunk-${key.slice(5)}-`
  const chunks = new Chunks((id) => get(prefix + id), namespace)
  const index = decodeManifest(head.manifest, head.digest)
  const view = new Index(chunks, index, selection ? time : -1)
  const name = selection?.collection
  const descriptor = name ? await view.descriptor(name) : undefined
  let scoped: Summary | undefined
  if (selection?.revisionCollections) {
    // Pin content references and live counts, including the key bundle. Unrelated
    // writes can advance the head without invalidating a paginated browser view.
    // Publication still compares and replaces the actual, current Space head.
    const scope = selection.revisionCollections
    check(!name || scope.includes(name), 503)
    const parts = []
    scoped = { bytes: 0, collections: {} }
    for (const key of scope) {
      const d = key === name ? descriptor : await view.descriptor(key)
      if (!d) continue
      const { count, bytes } = await new IndexedCollection(chunks, d, time).stats()
      parts.push([key, d, count])
      scoped.collections[key] = { modified: d.modified, count, bytes }
      scoped.bytes += bytes
    }
    revision = `scoped:${hash(JSON.stringify([scope, parts]))}`
  }
  const modified = name ? (descriptor?.modified ?? 0) : index.modified
  const skipped = selection?.beforeLoad?.(modified, revision, index.modified) === false
  let state: Snapshot = { modified: index.modified, collections: {} }
  let summary: Summary = { bytes: 0, collections: {} }
  let summaryScope: SummaryScope = 'none'
  let col: IndexedCollection | undefined
  if (!selection) {
    state = await view.materialize()
    summary = await new Index(chunks, index, time).summary()
    summaryScope = 'full'
  } else if (name) {
    if (!skipped && !selection.clear) {
      summaryScope = 'single'
      col = new IndexedCollection(chunks, descriptor, time)
    }
    if (descriptor) {
      const items: Record<string, Item> = {}
      state.collections[':' + name] = { modified, items }
      if (col) {
        summary = await single(col, name, modified)
        if (
          selection.pinnedAt !== undefined &&
          summary.collections[name].count < descriptor.count
        ) {
          const prior = await new IndexedCollection(chunks, descriptor, selection.pinnedAt).stats()
          check(prior.count === summary.collections[name].count, 412)
        }
        if (selection.ids)
          for (const [id, row] of await col.getMany(selection.ids)) items[':' + id] = row
      }
    }
  } else if (!selection.clear && !skipped) {
    const modifiedOnly = selection.info === 'collections'
    summary = scoped ?? (await view.summary(modifiedOnly))
    summaryScope = modifiedOnly ? 'modified' : 'full'
  }
  return { head, revision, index, view, time, chunks, state, col, skipped, summary, summaryScope }
}

export async function open(
  call: Call,
  did: string,
  kid: string,
  generation: string,
  selection?: Selection,
) {
  const repo = { space: ref(did), repo: did }
  const key = 'head-' + hash(kid)
  const get = async (rkey: string, signal?: AbortSignal) => {
    const record = await call('getRecord', { ...repo, collection, rkey }, 'RecordNotFound', signal)
    if (record === null) return null
    check(v.is(jsonObject, record?.value), 503)
    return record.value
  }
  const scope = selection && { ...selection, ids: selection.ids?.slice() }
  const snapshot = await readSnapshot(
    get,
    key,
    `${repo.space}/${key}/`,
    requireGeneration(call, did, generation),
    scope,
  )
  const { head, state, time, chunks, view, revision, index, col } = snapshot
  const name = scope?.collection
  const missing = name && !state.collections[':' + name]
  let { summary, summaryScope } = snapshot
  const usage: {
    bytes: number
    manifest: number
    manifestLimit: number
    cleanup?: Awaited<ReturnType<typeof publish>>['cleanup']
    verification?: CommitVerification
  } = {
    bytes: summary.bytes,
    manifest: Buffer.byteLength(head.manifest),
    manifestLimit: manifestBytes,
  }
  async function* scan(options: Parameters<IndexedCollection['scan']>[0]) {
    check(scope?.stream && col, 503)
    yield* col.scan(options)
  }
  // Only an unscoped import replaces state. Scoped writes never diff a partial snapshot.
  async function prepare(modified?: number, edits?: Map<string, Item | null>) {
    if (!scope) {
      check(modified === undefined && !edits, 503)
      return view.replace(state)
    }
    check(!scope.stream && v.is(timestamp, modified) && modified >= index.modified, 503)
    if (scope.clear) {
      check(!scope.ids && !edits, 503)
      return view.clear(name, modified)
    }
    check(name && scope.ids && edits, 503)
    const allowed = new Set(scope.ids)
    let deleting = edits.size > 0
    for (const [id, row] of edits) {
      check(allowed.has(id), 503)
      if (row !== null) deleting = false
    }
    // Deleting IDs from a missing collection advances only the global clock.
    if (missing && deleting) return { ...index, modified }
    return view.edit(name, new Map(edits), modified)
  }
  let attempted = false
  async function commit(modified?: number, edits?: Map<string, Item | null>) {
    check(
      !attempted && !scope?.readOnly && !snapshot.skipped && Number.isSafeInteger(head.version + 1),
      503,
    )
    attempted = true
    const updated = await prepare(modified, edits)
    // Resolve every fallible stats read against the pending tree before the
    // transaction. Summaries are pinned to this request's TTL cutoff.
    const pending = new Index(chunks, updated, time)
    const descriptor = name ? await pending.descriptor(name) : undefined
    const totals = name
      ? descriptor
        ? await single(new IndexedCollection(chunks, descriptor, time), name, descriptor.modified)
        : { bytes: 0, collections: {} }
      : await pending.summary()
    const detached = !scope || scope.clear ? view.refs(name) : undefined
    Object.assign(usage, await publish(call, did, key, get, head, updated, chunks, detached, usage))
    state.modified = updated.modified
    usage.bytes = totals.bytes
    summary = totals
    summaryScope = name ? 'single' : 'full'
  }
  return {
    state,
    time,
    scan,
    async collectionModified(name: string) {
      return (await view.descriptor(name))?.modified
    },
    get summary() {
      return summary
    },
    get summaryScope() {
      return summaryScope
    },
    commit,
    selectedName: name,
    usage,
    revision,
  }
}
