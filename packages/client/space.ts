import { deriveKeyId } from './crypto.js'
import { SyncConflictError, type SyncRequest } from './storage.js'
import type { ReadOptions, Snapshot, StoredRecord } from './types.js'
import { object, parse } from './validation.js'
import {
  catalog,
  check,
  compare,
  id,
  json,
  name,
  position,
  readPage,
  type Directory,
  type Key,
  type Load,
} from './space-index.js'

export interface SpaceStorageOptions {
  readonly did: string
  readonly keyId: string
  readonly proof: string
  /** Authenticated PDS transport. Paths start with /xrpc/. */
  readonly request: SyncRequest
  readonly spaceType?: string
}

export interface SpaceStorage {
  open(keyId: string, options?: ReadOptions): Promise<Omit<Snapshot, 'commit'>>
}

const utf8 = new TextEncoder()
async function hash(value: string | Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    typeof value === 'string' ? utf8.encode(value) : value,
  )
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .slice(0, -1)
}

export async function deriveSpaceProof(recoveryKey: string) {
  await deriveKeyId(recoveryKey)
  return hash('AT Firefox binding v1:' + recoveryKey.slice(14))
}

function decode(data: unknown) {
  check(typeof data === 'string' && data.length && data.length <= 64000)
  const binary = atob(data)
  check(btoa(binary) === data)
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

// Bound both the HTTP body and the decompressed manifest, even without
// Content-Length. Don't expose provider or JSON diagnostics to callers.
async function bounded(body: ReadableStream<Uint8Array> | null, max: number, signal?: AbortSignal) {
  check(body)
  const reader = body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    let bytes = 0
    let raw = new Uint8Array(Math.min(max, 4096))
    for (;;) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) return json(raw.subarray(0, bytes))
      check(bytes + value.length <= max)
      if (bytes + value.length > raw.length) {
        const grown = new Uint8Array(Math.min(max, Math.max(bytes + value.length, 2 * raw.length)))
        grown.set(raw)
        raw = grown
      }
      raw.set(value, bytes)
      bytes += value.length
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    cancel()
  }
}

export function createSpaceStorage({
  did,
  keyId,
  proof,
  request,
  spaceType = 'com.nickthesick.at-fire-sync.space',
}: SpaceStorageOptions): SpaceStorage {
  check(/^did:[a-z0-9]+:[\w.:%-]+$/.test(did) && keyId && /^[\w-]{43}$/.test(proof))
  check(/^[\w-]+(?:\.[\w-]+){2,}$/.test(spaceType))
  const space = `at:space/${did}/${spaceType}/firefox`
  const collection = spaceType.slice(0, spaceType.lastIndexOf('.')) + '.snapshot'
  function transport(signal?: AbortSignal) {
    async function get(op: string, args: Record<string, string>) {
      signal?.throwIfAborted()
      const response = await request(`/xrpc/com.atproto.space.${op}?${new URLSearchParams(args)}`, {
        method: 'GET',
        cache: 'no-store',
        signal,
      })
      if (response.status !== 200) {
        void response.body?.cancel().catch(() => {})
        throw new Error(`Space request failed (${response.status})`)
      }
      return object(await bounded(response.body, 1_000_000, signal))
    }
    async function record(rkey: string) {
      const value = object((await get('getRecord', { space, repo: did, collection, rkey })).value)
      check(value.$type === collection)
      return value
    }
    return { get, record }
  }

  return {
    async open(expected, { signal } = {}) {
      signal?.throwIfAborted()
      if (expected !== keyId) throw new Error('Sync key ID mismatch')
      const suffix = await hash(keyId)
      const generation = await hash(JSON.stringify(['AT Firefox generation v1', did, keyId, proof]))
      async function current(signal?: AbortSignal) {
        const { get, record } = transport(signal)
        const [policy, marker, head] = await Promise.all([
          get('getSpace', { space }),
          record('generation'),
          record('head-' + suffix),
        ])
        check(
          policy.space === space &&
            object(policy.policy).$type === 'com.atproto.personalspace.policy',
        )
        check(marker.version === 1 && marker.prefix === undefined && marker.digest === generation)
        const { format, version, prefix, manifest, digest } = head
        check(
          format === 3 &&
            head.count === undefined &&
            typeof version === 'number' &&
            Number.isSafeInteger(version) &&
            version > 0,
        )
        check(typeof prefix === 'string' && /^[a-f0-9]{64}$/.test(prefix))
        check(
          typeof manifest === 'string' &&
            manifest.length <= 64000 &&
            (await hash(manifest)) === digest,
        )
        signal?.throwIfAborted()
        return { revision: `${version}:${prefix}:${digest}`, manifest }
      }

      // Only index nodes are cached, and only within one checked operation.
      function chunks(signal?: AbortSignal) {
        const { record } = transport(signal)
        const cache = new Map<string, Uint8Array>()
        const load: Load = async (ref) => {
          signal?.throwIfAborted()
          const raw = decode((await record(`chunk-${suffix}-${ref}`)).content)
          check((await hash(raw)) === ref.slice(0, 43))
          signal?.throwIfAborted()
          return raw
        }
        const index: Load = async (ref) => {
          signal?.throwIfAborted()
          const hit = cache.get(ref)
          if (hit) return hit
          const bytes = await load(ref)
          if (cache.size >= 32) cache.delete(cache.keys().next().value!)
          cache.set(ref, bytes)
          return bytes
        }
        return { index, load }
      }

      const cutoff = Date.now() / 1000
      const { revision, manifest } = await current(signal)
      const stream = new Blob([decode(manifest)])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'))
      const root = await bounded(stream, 40000, signal)
      const dirs = new Map<string, Directory>()
      const collections = new Map<string, number>()
      for await (const [key, dir] of catalog(root, chunks(signal).index)) {
        dirs.set(key, dir)
        collections.set(key, dir.modified)
      }
      const scope = crypto.randomUUID()
      async function select(key: string, signal?: AbortSignal) {
        parse(name, key)
        if ((await current(signal)).revision !== revision) throw new SyncConflictError()
        return { dir: dirs.get(key), ...chunks(signal) }
      }

      return {
        did,
        keyId,
        revision,
        collections,
        async page(key, { limit = 100, after, cursor, signal } = {}) {
          check(Number.isSafeInteger(limit) && limit > 0)
          if (after !== undefined)
            check(Number.isFinite(after) && after >= 0 && after <= Number.MAX_SAFE_INTEGER)
          const prefix = `${scope}:${key}:${after ?? ''}:`
          let to: Key | undefined,
            offset = 0
          if (cursor !== undefined) {
            check(cursor.startsWith(prefix) && cursor.length <= 1024)
            const data = json(utf8.encode(cursor.slice(prefix.length)))
            check(
              Array.isArray(data) &&
                data.length === 2 &&
                Number.isSafeInteger(data[1]) &&
                data[1] >= 0,
            )
            to = parse(position, data[0])
            offset = data[1]
          }
          const items: StoredRecord[] = []
          const { dir, index, load } = await select(key, signal)
          if (!dir) {
            check(!to)
            return { items }
          }
          // Resume at the inclusive page boundary and the next reverse row
          // offset. Even a long expired run yields control back to the caller.
          let budget = 16
          let upper: Key | undefined
          for await (const [last, p] of dir.pages(index, { to, reverse: true })) {
            if (to) {
              check(compare(to, last) === 0 && offset < p.count)
              to = undefined
            }
            if (after !== undefined && last[0] <= after) break
            check(!upper || compare(last, upper) < 0)
            upper = p.first
            const more = () => ({ items, next: prefix + JSON.stringify([last, offset]) })
            if (budget-- === 0 || items.length >= Math.min(limit, 100)) return more()
            if (p.expires === undefined || p.expires > cutoff) {
              const rows = await readPage(load, last, p)
              for (; offset < rows.length; offset++) {
                const { expires, ...row } = rows[rows.length - 1 - offset]
                if (after !== undefined && row.modified <= after) return { items }
                if (expires !== undefined && expires <= cutoff) continue
                if (items.length >= Math.min(limit, 100)) return more()
                items.push(row)
              }
            }
            offset = 0
          }
          check(!to)
          return { items }
        },
        async getMany(key, ids, { signal } = {}) {
          const result = new Map<string, StoredRecord>()
          const wanted = [...new Set(ids)].sort()
          for (const value of wanted) parse(id, value)
          const { dir, index, load } = await select(key, signal)
          if (!dir) return result
          const keys: Key[] = []
          for (const value of wanted) {
            for await (const [, modified] of dir.ids(index, { from: value, to: value })) {
              keys.push([modified, value])
              break
            }
          }
          // Logical positions group adjacent hits even for unordered IDs.
          keys.sort(compare)
          for (let i = 0; i < keys.length;) {
            const start = keys[i]
            const target = await dir.pages(index, { from: start }).next()
            check(!target.done)
            const [last, p] = target.value
            check(compare(p.first, start) <= 0)
            const rows = await readPage(load, last, p)
            const byId = new Map(rows.map((row) => [row.id, row]))
            while (i < keys.length && compare(keys[i], last) <= 0) {
              const [modified, value] = keys[i++]
              const hit = byId.get(value)
              check(hit && hit.modified === modified)
              const { expires, ...row } = hit
              if (expires === undefined || expires > cutoff) result.set(value, row)
            }
          }
          return result
        },
      }
    },
  }
}
