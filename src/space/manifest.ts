import { deflateRawSync, inflateRawSync } from 'node:zlib'
import * as v from 'valibot'
import { check, Failure, json, parse } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import {
  snapshotSchema,
  timestamp,
  validate,
  type Snapshot,
  type Selection,
  type Summary,
  type Item,
} from './snapshot.ts'
import {
  pageSchema,
  checkPage,
  describe,
  live,
  paginate,
  selectPages,
  compare,
  chunkBytes,
  chunkRef,
  type Page,
} from './pages.ts'
import {
  directorySize,
  fingerprints,
  lookup,
  partition,
  maxMoves,
  moveToEnd,
  reuseDirectory,
  type Loaded,
} from './directory.ts'

export const profileBytes = 32 * 1024 * 1024
export const manifestBytes = 64000
const indexBytes = 512 * 1024
const chunkContent = v.pipe(v.string(), v.nonEmpty(), v.maxLength((chunkBytes * 4) / 3))
const manifestSchema = snapshotSchema(
  v.strictObject({
    modified: timestamp,
    pages: v.array(pageSchema),
    directory: v.optional(v.array(chunkRef)),
    moves: v.optional(
      v.pipe(v.array(v.pipe(v.number(), v.safeInteger(), v.minValue(0))), v.maxLength(maxMoves)),
    ),
  }),
)
export type Manifest = v.InferOutput<typeof manifestSchema>

// Bound both the wire representation and the expanded index. Compression
// keeps per-page metadata and repeated upload suffixes out of the byte budget.
function decode(data: string, digest: string) {
  check(Buffer.byteLength(data) <= manifestBytes && hash(data) === digest, 503)
  const compressed = Buffer.from(data, 'base64')
  check(compressed.toString('base64') === data, 503)
  let raw: Buffer
  try {
    raw = inflateRawSync(compressed, { maxOutputLength: indexBytes })
  } catch {
    throw new Failure(503)
  }
  return parse(v.pipe(json, manifestSchema), raw.toString(), 503)
}

export function summary(index: Manifest, time: number): Summary {
  let bytes = 0
  const collections = Object.fromEntries(
    Object.entries(index.collections).map(([name, col]) => {
      const stats = { count: 0, bytes: 0, modified: col.modified }
      for (const page of col.pages) {
        const current = live(page, time)
        stats.count += current.count
        stats.bytes += current.bytes
      }
      bytes += stats.bytes
      return [name.slice(1), stats]
    }),
  )
  return { bytes, collections }
}

// Charge the exact size of the joined JSON items map, including a repeated
// reference each time it's used. A digest has one live upload per revision.
function inventory(index: Manifest, status: number) {
  const refs = new Map<string, string>()
  function register(ref: string) {
    const digest = ref.slice(0, 43)
    check(!refs.has(digest) || refs.get(digest) === ref, 503)
    refs.set(digest, ref)
  }
  let bytes = 0
  for (const col of Object.values(index.collections)) {
    let previous = 0
    bytes += col.pages.length ? 1 : 2
    for (const page of col.pages) {
      checkPage(page, previous, col.modified)
      previous = page.max
      bytes += page.length - 1
      page.chunks.forEach(register)
    }
    const size = directorySize(col.pages)
    check((col.directory?.length ?? 0) === Math.ceil(size / chunkBytes), 503)
    if (col.moves)
      check(
        col.moves.every((position) => position < size / 2),
        503,
      )
    col.directory?.forEach(register)
  }
  check(bytes <= profileBytes && refs.size <= 2048, status)
  return { refs, bytes }
}

type Boundaries = Map<string, Set<string>>
type Base = {
  index: Manifest
  ends: Boundaries
  selection?: Selection
  directories: Map<Page, Buffer>
  loaded: Loaded
}

// Only the explicitly opened collection can be replaced. Filtered reads and
// metadata reads must never accidentally publish a partial view as a snapshot.
export function encode(state: Snapshot, previous: Map<string, string>, base?: Base) {
  validate(state)
  const index: Manifest = { modified: state.modified, collections: {} }
  const selection = base?.selection
  if (base && selection) {
    check(
      selection.newer === undefined &&
        selection.older === undefined &&
        selection.limit === undefined,
      503,
    )
    if (selection.clear) check(!selection.ids && !Object.keys(state.collections).length, 503)
    if (!selection.clear || selection.collection !== undefined) {
      const key = ':' + selection.collection
      check(
        selection.collection && Object.keys(state.collections).every((name) => name === key),
        503,
      )
      if (selection.ids && base.index.collections[key]) check(state.collections[key], 503)
      index.collections = { ...base.index.collections }
      delete index.collections[key]
    }
    check(state.modified >= base.index.modified, 503)
  }
  // Newly introduced digests have a private upload suffix, so competing
  // writers can't collect one another's staged data or resurrect retired keys.
  const upload = hash(random()).slice(0, 22)
  const added = new Map<string, string>()
  function store(raw: Buffer) {
    const chunks: string[] = []
    for (let i = 0; i < raw.length; i += chunkBytes) {
      const content = raw.subarray(i, i + chunkBytes).toString('base64')
      const digest = hash(content)
      const ref = previous.get(digest) ?? `${digest}-${upload}`
      if (!previous.has(digest)) added.set(ref, content)
      chunks.push(ref)
    }
    return chunks
  }
  let total = 0
  for (const [name, { modified, items }] of Object.entries(state.collections)) {
    const pages: Page[] = []
    const parts: Buffer[] = []
    function append(group: typeof items, ends?: Set<string>) {
      for (const { rows, raw } of paginate(group, ends)) {
        total += raw.length - 1
        check(total <= profileBytes, 413)
        pages.push(describe(rows, raw.length, store(raw)))
        parts.push(fingerprints(rows))
      }
    }
    const old = base?.index.collections[name]
    if (selection?.ids && base && old?.directory?.length) {
      const { groups, extra } = partition(
        old.pages,
        base.loaded,
        items,
        selection.ids,
        base.index.modified,
        selection.deleteOnly,
      )
      for (const page of old.pages) {
        const group = groups.get(page)
        if (group) append(group)
        else {
          pages.push(page)
          parts.push(base.directories.get(page)!)
        }
      }
      append(extra)
    } else append(items, base?.ends.get(name))
    const col: Manifest['collections'][string] = { modified, pages }
    if (directorySize(pages)) {
      const next = Buffer.concat(parts)
      const reuse = old && base && reuseDirectory(old, base.directories, next)
      Object.assign(col, reuse ?? { directory: store(next) })
    }
    index.collections[name] = col
  }
  const { refs: live, bytes } = inventory(index, 413)
  const raw = JSON.stringify(index)
  check(Buffer.byteLength(raw) <= indexBytes, 413)
  const data = deflateRawSync(raw).toString('base64')
  check(data.length <= manifestBytes, 413)
  return { data, added, live, bytes, index }
}

// Store only verified immutable strings. Each open rechecks policy and head,
// and parses fresh objects so caller mutations cannot poison other requests.
const cache = new Map<string, string>()
let cached = 0
export function remember(key: string, content: string) {
  cached -= cache.get(key)?.length ?? 0
  cache.delete(key)
  cache.set(key, content)
  cached += content.length
  while (cached > 48 * 1024 * 1024 || cache.size > 4096) {
    const oldest = cache.keys().next().value!
    cached -= cache.get(oldest)!.length
    cache.delete(oldest)
  }
}

async function fetchChunks(
  selected: { chunks: string[]; length: number }[],
  get: (ref: string) => Promise<any>,
  namespace?: string,
) {
  const sizes = new Map<string, number>()
  for (const page of selected) {
    page.chunks.forEach((ref, i) => {
      const size = Math.min(chunkBytes, page.length - i * chunkBytes)
      check(!sizes.has(ref) || sizes.get(ref) === size, 503)
      sizes.set(ref, size)
    })
  }
  // Drain hits before misses can displace them. One queue across collections.
  const hits: string[] = [],
    misses: string[] = []
  for (const ref of sizes.keys()) {
    if (namespace && cache.has(namespace + ref)) hits.push(ref)
    else misses.push(ref)
  }
  const queue = hits.concat(misses).values()
  const chunks = new Map<string, Buffer>()
  let failed = false
  async function worker() {
    try {
      for (const ref of queue) {
        if (failed) return
        const key = namespace + ref
        const hit = namespace && cache.get(key)
        const content = parse(chunkContent, hit || (await get(ref))?.content, 503)
        const raw = Buffer.from(content, 'base64')
        check(raw.length === sizes.get(ref), 503)
        check(
          hit || (hash(content) === ref.slice(0, 43) && raw.toString('base64') === content),
          503,
        )
        if (namespace) remember(key, content)
        chunks.set(ref, raw)
      }
    } catch (error) {
      failed = true
      throw error
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, sizes.size) }, worker))
  return chunks
}

export async function restore(
  data: string,
  digest: string,
  get: (ref: string) => Promise<any>,
  namespace?: string,
  selection?: Selection,
  revision = '',
) {
  const index = decode(data, digest)
  const { refs, bytes } = inventory(index, 503)
  const modified = selection?.collection
    ? (index.collections[':' + selection.collection]?.modified ?? 0)
    : index.modified
  const skipped = selection?.beforeLoad?.(modified, revision, index.modified) === false
  const selected = new Map<string, Page[]>()
  const directories = new Map<Page, Buffer>()
  const loaded: Loaded = new Map()
  const files: { chunks: string[]; length: number }[] = []
  for (const [name, col] of Object.entries(index.collections)) {
    if (
      skipped ||
      selection?.clear ||
      (selection && (!selection.collection || name !== ':' + selection.collection))
    )
      continue
    const pages = selectPages(col.pages, selection)
    selected.set(name, pages)
    if (col.directory?.length && (selection?.ids || pages.length === col.pages.length))
      files.push({ chunks: col.directory, length: directorySize(col.pages) })
  }
  // Full reads fetch the directory alongside data. ID reads use it first to
  // narrow the second wave to candidates and the append page.
  if (!selection?.ids) files.push(...Array.from(selected.values()).flat())
  let chunks = await fetchChunks(files, get, namespace)
  for (const [name, pages] of selected) {
    const col = index.collections[name]
    if (!col.directory?.length || (!selection?.ids && pages.length !== col.pages.length)) continue
    const data = Buffer.concat(col.directory.map((ref) => chunks.get(ref)!))
    for (const position of col.moves ?? []) moveToEnd(data, position)
    let offset = 0
    for (const page of col.pages) {
      const end = offset + page.count * 2
      directories.set(page, data.subarray(offset, end))
      offset = end
    }
    if (selection?.ids)
      selected.set(
        name,
        lookup(pages, selection.ids, directories, !selection.readOnly && !selection.deleteOnly),
      )
  }
  if (selection?.ids)
    chunks = await fetchChunks(Array.from(selected.values()).flat(), get, namespace)
  const state: Snapshot = { modified: index.modified, collections: {} }
  const ends: Boundaries = new Map()
  for (const [name, pages] of selected) {
    const { modified } = index.collections[name]
    const items: Record<string, Item> = {}
    const boundaries = new Set<string>()
    let last: Item | undefined
    for (const page of pages) {
      const raw = Buffer.concat(page.chunks.map((ref) => chunks.get(ref)!))
      const text = raw.toString()
      const part = parse(json, text, 503)
      const validated = validate({ modified, collections: { [name]: { modified, items: part } } })
      const rows = Object.values(validated.collections[name].items)
      check(rows.length === page.count && JSON.stringify(part) === text, 503)
      check(JSON.stringify(describe(rows, raw.length, page.chunks)) === JSON.stringify(page), 503)
      const directory = directories.get(page)
      if (directory) check(fingerprints(rows).equals(directory), 503)
      if (selection?.ids) loaded.set(page, new Map(rows.map((row) => [row.id, row.modified])))
      if (last) boundaries.add(last.id)
      for (const row of rows) {
        const key = ':' + row.id
        check(!items[key] && (!last || compare(last, row) < 0), 503)
        items[key] = row
        last = row
      }
    }
    ends.set(name, boundaries)
    state.collections[name] = { modified, items }
  }
  return { state, refs, bytes, index, ends, directories, loaded, skipped }
}
