import { deflateRawSync, inflateRawSync } from 'node:zlib'
import * as v from 'valibot'
import { hash } from '../core/crypto.ts'
import { check, Failure, jsonObject } from '../core/validation.ts'
import { checkRef, Chunks } from './chunks.ts'
import {
  checkName,
  directory,
  validateDescriptor,
  validationIO,
  type Descriptor,
} from './directory.ts'
import { IndexedCollection } from './indexed.ts'
import { timestamp, validate, type Item, type Snapshot, type Summary } from './snapshot.ts'
import { Tree, type ChunkIO, type Root } from './tree.ts'

export const manifestBytes = 64000
const rootBytes = 40000
// Leave space for the timestamp and JSON envelope even with incompressible keys.
const inlineBytes = rootBytes - 128
export type Manifest = { modified: number; collections: Root<string, Descriptor> }

export function emptyManifest(): Manifest {
  return { modified: 0, collections: { inline: [] } }
}

function compare(a: string, b: string) {
  checkName(a)
  checkName(b)
  return a < b ? -1 : a > b ? 1 : 0
}

function collections(io: ChunkIO, index: Manifest) {
  check(v.is(jsonObject, index) && Object.keys(index).length === 2, 503)
  const { modified, collections: root } = index
  check(v.is(timestamp, modified), 503)
  const tree = new Tree<string, Descriptor>(
    io,
    root,
    compare,
    ({ count, bytes }) => ({ count, bytes }),
    (name, descriptor) => {
      validateDescriptor(name, descriptor)
      check(descriptor.modified <= modified, 503)
    },
    inlineBytes,
  )
  if ('ref' in root && io.checkRef !== checkRef) checkRef(root.ref)
  return tree
}

export function encodeManifest(index: Manifest) {
  collections(validationIO, index)
  const raw = JSON.stringify(index)
  check(Buffer.byteLength(raw) <= rootBytes, 413)
  const data = deflateRawSync(raw).toString('base64')
  check(data.length <= manifestBytes, 413)
  return { data, digest: hash(data) }
}

export function decodeManifest(data: string, digest: string): Manifest {
  check(typeof data === 'string' && data.length <= manifestBytes && hash(data) === digest, 503)
  const compressed = Buffer.from(data, 'base64')
  check(compressed.toString('base64') === data, 503)
  try {
    const raw = inflateRawSync(compressed, { maxOutputLength: rootBytes })
    const text = raw.toString()
    check(Buffer.from(text).equals(raw), 503)
    const index = JSON.parse(text)
    collections(validationIO, index)
    return index
  } catch {
    throw new Failure(503)
  }
}

export class Index {
  private readonly io: ChunkIO
  private readonly index: Manifest
  private readonly time: number
  private readonly tree: Tree<string, Descriptor>

  constructor(io: ChunkIO, index: Manifest, time: number) {
    this.io = io
    this.index = index
    this.time = time
    this.tree = collections(io, index)
  }

  async descriptor(name: string) {
    checkName(name)
    return (await this.tree.get(name))?.[1]
  }

  async collection(name: string) {
    return new IndexedCollection(this.io, await this.descriptor(name), this.time)
  }

  async summary(modifiedOnly = false, parallelExpiry = false): Promise<Summary> {
    let bytes = 0
    const result = new Map<string, Summary['collections'][string]>()
    // Cold account reads may need separate expiry roots for many collections.
    // Bound the outstanding descriptors to the six read slots in Chunks.
    const batch: [string, Descriptor][] = []
    const flush = async () => {
      const stats = await Promise.all(
        batch.map(([, d]) => new IndexedCollection(this.io, d, this.time).stats()),
      )
      for (const [i, [name, d]] of batch.entries()) {
        result.set(name, { ...stats[i], modified: d.modified })
        bytes += stats[i].bytes
      }
      batch.length = 0
    }
    for await (const [name, descriptor] of this.tree.scan()) {
      if (parallelExpiry && !modifiedOnly) {
        batch.push([name, descriptor])
        if (batch.length === 6) await flush()
        continue
      }
      const stats = modifiedOnly
        ? descriptor
        : await new IndexedCollection(this.io, descriptor, this.time).stats()
      result.set(name, { count: stats.count, bytes: stats.bytes, modified: descriptor.modified })
      bytes += stats.bytes
    }
    if (batch.length) await flush()
    return { bytes, collections: Object.fromEntries(result) }
  }

  async edit(name: string, rows: Map<string, Item | null>, modified: number): Promise<Manifest> {
    check(v.is(timestamp, modified) && modified >= this.index.modified, 503)
    const descriptor = await (await this.collection(name)).edit(rows, modified)
    const tree = collections(this.io, { modified, collections: this.index.collections })
    return { modified, collections: await tree.edit([[name, descriptor]]) }
  }

  async clear(name: string | undefined, modified: number): Promise<Manifest> {
    check(v.is(timestamp, modified) && modified >= this.index.modified, 503)
    if (name === undefined) return { modified, collections: { inline: [] } }
    checkName(name)
    return { modified, collections: await this.tree.edit([[name, null]]) }
  }

  // Maintenance only removes rows that are already invisible. Preserve both
  // Firefox clocks even when several collections share the same catalog path.
  async prune(expired: Map<string, Map<string, null>>): Promise<Manifest> {
    if (!expired.size) return this.index
    const changes: [string, Descriptor][] = []
    for (const [name, rows] of expired) {
      const descriptor = await this.descriptor(name)
      check(descriptor, 503)
      const col = new IndexedCollection(this.io, descriptor, -1)
      changes.push([name, await col.edit(rows, descriptor.modified)])
    }
    return { modified: this.index.modified, collections: await this.tree.edit(changes) }
  }

  async *refs(name?: string): AsyncGenerator<string> {
    if (name !== undefined) {
      yield* (await this.collection(name)).refs()
      return
    }
    // The consumer may delete each batch as it is yielded. Keep the catalog
    // readable until the last collection has been traversed.
    for await (const [, descriptor] of this.tree.scan())
      yield* new IndexedCollection(this.io, descriptor, this.time).refs()
    yield* this.tree.refs()
  }

  async materialize(verify = false): Promise<Snapshot> {
    const state: Snapshot = { modified: this.index.modified, collections: {} }
    for await (const [name, descriptor] of this.tree.scan()) {
      const collection = new IndexedCollection(this.io, descriptor, this.time)
      const items: Record<string, Item> = {}
      let bytes = 0
      for await (const row of collection.scan({})) {
        const key = ':' + row.id
        check(!items[key], 503)
        items[key] = row
        bytes += Buffer.byteLength(row.payload)
      }
      const stats = await collection.stats()
      check(Object.keys(items).length === stats.count && bytes === stats.bytes, 503)
      if (verify) await verifyDirectories(this.io, descriptor, items)
      state.collections[':' + name] = { modified: descriptor.modified, items }
    }
    return validate(state)
  }

  // Build from scratch, including expired records. Publication owns retirement
  // of the detached old tree once the new head is confirmed.
  async replace(state: Snapshot): Promise<Manifest> {
    validate(state)
    const entries: [string, Descriptor][] = []
    for (const [key, { items, modified }] of Object.entries(state.collections)) {
      const rows = new Map(Object.values(items).map((row) => [row.id, row]))
      const descriptor = await new IndexedCollection(this.io, undefined, -1).edit(rows, modified)
      entries.push([key.slice(1), descriptor])
    }
    const modified = state.modified
    const tree = collections(this.io, { modified, collections: { inline: [] } })
    return { modified, collections: await tree.edit(entries) }
  }
}

// A valid digest authenticates bytes, but a directory can still omit a row
// or point at the wrong revision. Offline verification checks both directions.
async function verifyDirectories(io: ChunkIO, descriptor: Descriptor, items: Record<string, Item>) {
  const { ids, expiry } = directory(io, descriptor)
  let count = 0
  for await (const [id, modified] of ids.scan()) {
    check(items[':' + id]?.modified === modified, 503)
    count++
  }
  check(count === descriptor.count, 503)
  let expiring = 0
  for (const row of Object.values(items)) if (row.expires !== undefined) expiring++
  for await (const [[expires, id], bytes] of expiry.scan()) {
    const row = items[':' + id]
    check(row?.expires === expires && Buffer.byteLength(row.payload) === bytes, 503)
    expiring--
  }
  check(expiring === 0, 503)
}

export async function buildSnapshot(state: Snapshot, allocate?: () => string) {
  const io = new Chunks(async () => null, undefined, allocate)
  const index = await new Index(io, emptyManifest(), -1).replace(state)
  return { ...encodeManifest(index), added: io.added }
}

export async function verifySnapshot(
  head: { manifest: string; digest: string },
  fetch: (ref: string) => Promise<any>,
) {
  // Traverse each physical tree exactly once, with no namespace cache. Every
  // reference has one owner so detached subtrees can be retired independently.
  const refs = new Set<string>()
  class VerificationChunks extends Chunks {
    override async get(ref: string) {
      check(!refs.has(ref), 503)
      refs.add(ref)
      return super.get(ref)
    }
  }
  const io = new VerificationChunks(fetch)
  const index = new Index(io, decodeManifest(head.manifest, head.digest), -1)
  const state = await index.materialize(true)
  return { state, refs }
}
