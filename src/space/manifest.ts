import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { object, parse, timestamp, validate, type Snapshot } from './snapshot.ts'

export const profileBytes = 32 * 1024 * 1024
export const manifestBytes = 64000
const chunkBytes = 48000
type Manifest = {
  modified: number
  collections: Record<string, { modified: number; chunks: string[] }>
}

// Keep boundaries local to the edit: after 32 bytes this rolling hash has
// forgotten the previous bytes. Cut on an anchor or at the PDS record limit.
function* split(raw: Buffer) {
  let start = 0
  while (start < raw.length) {
    const limit = Math.min(start + chunkBytes, raw.length)
    let end = limit
    let rolling = 0
    for (let i = start + 38000 - 32; i < limit; i++) {
      rolling = (rolling << 1) + Math.imul(raw[i] + 1, 0x9e3779b1)
      if (i >= start + 38000 && rolling >>> 19 === 0) {
        end = i + 1
        break
      }
    }
    yield raw.subarray(start, end).toString('base64')
    start = end
  }
}

// A digest can be reused only from the opened revision. Newly introduced
// digests have a private upload suffix, so even two identical concurrent
// writes can never collect one another's staged data or resurrect retired keys.
export function encode(state: Snapshot, previous: Map<string, string>) {
  validate(state)
  const manifest: Manifest = { modified: state.modified, collections: {} }
  const upload = hash(random()).slice(0, 22)
  const live = new Map<string, string>()
  const added = new Map<string, string>()
  let bytes = 0
  for (const [name, { modified, items }] of Object.entries(state.collections)) {
    const raw = Buffer.from(JSON.stringify(items))
    bytes += raw.length
    check(bytes <= profileBytes, 413)
    const chunks: string[] = []
    for (const content of split(raw)) {
      const digest = hash(content)
      const ref = previous.get(digest) ?? `${digest}-${upload}`
      if (!previous.has(digest)) added.set(ref, content)
      live.set(digest, ref)
      chunks.push(ref)
    }
    manifest.collections[name] = { modified, chunks }
  }
  const data = JSON.stringify(manifest)
  check(Buffer.byteLength(data) <= manifestBytes, 413)
  return { data, added, live, bytes }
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

export async function restore(
  data: string,
  digest: string,
  get: (ref: string) => Promise<any>,
  namespace?: string,
) {
  check(
    typeof data === 'string' && Buffer.byteLength(data) <= manifestBytes && hash(data) === digest,
    503,
  )
  const index: Manifest = parse(data)
  check(
    object(index, ['modified', 'collections']) &&
      timestamp(index.modified) &&
      object(index.collections),
    503,
  )
  const state: Snapshot = { modified: index.modified, collections: {} }
  const refs = new Map<string, string>()
  const counts = new Map<string, number>()
  async function fetchChunk(ref: string) {
    const key = namespace + ref
    const hit = namespace && cache.get(key)
    const content = hit || (await get(ref))?.content
    check(typeof content === 'string' && content.length && content.length <= 64000, 503)
    const raw = Buffer.from(content, 'base64')
    check(hit || (hash(content) === ref.slice(0, 43) && raw.toString('base64') === content), 503)
    if (namespace) remember(key, content)
    return raw
  }
  for (const [name, col] of Object.entries(index.collections)) {
    check(
      /^:[\w.-]{1,32}$/.test(name) &&
        object(col, ['modified', 'chunks']) &&
        timestamp(col.modified) &&
        col.modified <= index.modified &&
        Array.isArray(col.chunks) &&
        col.chunks.length,
      503,
    )
    for (const ref of col.chunks) {
      check(typeof ref === 'string' && /^[\w-]{43}-[\w-]{22}$/.test(ref), 503)
      const id = ref.slice(0, 43)
      check(!refs.has(id) || refs.get(id) === ref, 503)
      refs.set(id, ref)
      counts.set(ref, (counts.get(ref) ?? 0) + 1)
    }
  }

  // Share one queue across collections. Fetch once, charge every occurrence.
  // Consume resident chunks before any miss can evict another account's hits.
  const hits: [string, number][] = []
  const misses: [string, number][] = []
  for (const entry of counts) {
    const resident = namespace && cache.has(namespace + entry[0])
    ;(resident ? hits : misses).push(entry)
  }
  const queue = hits.concat(misses).values()
  const chunks = new Map<string, Buffer>()
  let bytes = 0
  let failed = false
  async function worker() {
    try {
      for (const [ref, count] of queue) {
        if (failed) return
        const raw = await fetchChunk(ref)
        bytes += raw.length * count
        check(bytes <= profileBytes, 503)
        chunks.set(ref, raw)
      }
    } catch (error) {
      failed = true
      throw error
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, counts.size) }, worker))

  for (const [name, col] of Object.entries(index.collections)) {
    const parts = col.chunks.map((ref) => chunks.get(ref)!)
    state.collections[name] = {
      modified: col.modified,
      items: parse(Buffer.concat(parts).toString()),
    }
  }
  return { state: validate(state), refs, bytes }
}
