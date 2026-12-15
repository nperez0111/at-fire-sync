import * as v from 'valibot'
import { check, jsonObject } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { validate, type Item, type Selection, type Snapshot, type Summary } from './snapshot.ts'
import { decodeManifest, Index, manifestBytes } from './manifest.ts'
import { Chunks } from './chunks.ts'
import { checkFormat } from './format.ts'
import type { Call } from './remote.ts'
import { requireGeneration } from './generation.ts'
import { collection, ref } from './personal.ts'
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

async function single(index: Index, name: string, modified: number): Promise<Summary> {
  const stats = await (await index.collection(name)).stats()
  return { bytes: stats.bytes, collections: { [name]: { modified, ...stats } } }
}

async function selectedRows(view: Index, name: string, selection: Selection) {
  const col = await view.collection(name)
  const { ids, newer, older, limit } = selection
  if (ids) return col.getMany(ids)
  const rows = new Map<string, Item>()
  if (limit === 0) return rows
  for await (const row of col.scan({ newer, older, limit, reverse: limit !== undefined })) {
    rows.set(row.id, row)
    if (rows.size === limit) break
  }
  return rows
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
  check(head, 503)
  checkFormat(head)
  check(v.is(headSchema, head), 503)
  const { version } = head
  const revision = `${version}:${head.prefix}:${head.digest}`
  const prefix = `chunk-${key.slice(5)}-`
  const chunks = new Chunks((id) => get(prefix + id), namespace)
  const index = decodeManifest(head.manifest, head.digest)
  const view = new Index(chunks, index, selection ? time : -1)
  const name = selection?.collection
  const descriptor = name ? await view.descriptor(name) : undefined
  const modified = name ? (descriptor?.modified ?? 0) : index.modified
  const skipped = selection?.beforeLoad?.(modified, revision, index.modified) === false
  let state: Snapshot = { modified: index.modified, collections: {} }
  let summary: Summary = { bytes: 0, collections: {} }
  let summaryScope: SummaryScope = 'none'
  let original = new Map<string, Item>()
  if (!selection) {
    state = await view.materialize()
    summary = await new Index(chunks, index, time).summary()
    summaryScope = 'full'
  } else if (name) {
    const items: Record<string, Item> = {}
    if (descriptor) state.collections[':' + name] = { modified, items }
    if (!skipped && !selection.clear) summaryScope = 'single'
    if (descriptor && summaryScope === 'single') {
      summary = await single(view, name, modified)
      if (!selection.stream) original = await selectedRows(view, name, selection)
      // Callers may edit a row in place, including its TTL alone.
      for (const [id, row] of original) items[':' + id] = { ...row }
    }
  } else if (!selection.clear && !skipped) {
    const modifiedOnly = selection.info === 'collections'
    summary = await view.summary(modifiedOnly)
    summaryScope = modifiedOnly ? 'modified' : 'full'
  }
  return {
    head,
    version,
    prefix,
    revision,
    index,
    view,
    time,
    chunks,
    state,
    original,
    skipped,
    summary,
    summaryScope,
    bytes: summary.bytes,
  }
}

async function prepare(snapshot: Awaited<ReturnType<typeof readSnapshot>>, scope?: Selection) {
  const { state, view, index, original } = snapshot
  if (!scope) return view.replace(state)
  validate(state)
  const { collection: name, ids } = scope
  check(
    !scope.stream &&
      scope.limit === undefined &&
      scope.newer === undefined &&
      scope.older === undefined &&
      state.modified >= index.modified,
    503,
  )
  if (scope.clear) {
    check(!ids, 503)
    return view.clear(name, state.modified)
  }
  check(name, 503)
  const col = state.collections[':' + name]
  if (!col) {
    // A delete by ID on a missing collection only touches the global time.
    check(ids && !(await view.descriptor(name)), 503)
    return { ...index, modified: state.modified }
  }
  const keys = ids
    ? new Set(ids)
    : new Set([...original.keys(), ...Object.keys(col.items).map((k) => k.slice(1))])
  const edits = new Map<string, Item | null>()
  for (const id of keys) {
    const row = col.items[':' + id]
    if (JSON.stringify(original.get(id)) !== JSON.stringify(row)) edits.set(id, row ?? null)
  }
  const updated = await view.edit(name, edits, col.modified)
  return { ...updated, modified: state.modified }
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
  const get = async (rkey: string) => {
    const record = await call('getRecord', { ...repo, collection, rkey }, 'RecordNotFound')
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
  const { head, state, time, version, chunks, view, revision } = snapshot
  let { summary, summaryScope } = snapshot
  const usage = {
    bytes: summary.bytes,
    manifest: Buffer.byteLength(head.manifest),
    manifestLimit: manifestBytes,
  }
  async function* scan(options: {
    newer?: number
    older?: number
    reverse?: boolean
    limit?: number
  }) {
    check(scope?.collection && scope.stream && !snapshot.skipped, 503)
    yield* (await view.collection(scope.collection)).scan(options)
  }
  let attempted = false
  async function commit() {
    check(
      !attempted && !scope?.readOnly && !snapshot.skipped && Number.isSafeInteger(version + 1),
      503,
    )
    attempted = true
    const updated = await prepare(snapshot, scope)
    // Resolve every fallible stats read against the pending tree before the
    // transaction. Summaries are pinned to this request's TTL cutoff.
    const pending = new Index(chunks, updated, time)
    const name = scope?.collection
    const descriptor = name ? await pending.descriptor(name) : undefined
    const totals = name
      ? descriptor
        ? await single(pending, name, descriptor.modified)
        : { bytes: 0, collections: {} }
      : await pending.summary()
    const detached = !scope || scope.clear ? view.refs(name) : undefined
    usage.manifest = await publish(call, did, key, get, head, updated, chunks, detached)
    usage.bytes = totals.bytes
    summary = totals
    summaryScope = name ? 'single' : 'full'
  }
  return {
    state,
    time,
    scan,
    summary: (_at: number) => summary,
    get summaryScope() {
      return summaryScope
    },
    commit,
    owner: did,
    selectedName: scope?.collection,
    usage,
    revision,
  }
}
