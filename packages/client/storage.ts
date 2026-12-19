import { sealed, type Snapshot, type Storage, type StoredRecord } from './types.js'

/** Append path (including query) to /1.5/{uid}, sign and send once. Return HTTP errors as responses. */
export type SyncRequest = (path: string, init: RequestInit) => Promise<Response>

export interface SyncStorageOptions {
  /** The authenticated account and key generation bound to request. */
  readonly did: string
  readonly keyId: string
  readonly request: SyncRequest
}

export class SyncConflictError extends Error {
  constructor() {
    super('Sync snapshot is stale')
    this.name = 'SyncConflictError'
  }
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid Sync storage data')
}

function object(value: unknown): asserts value is Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value))
}

function recordId(id: unknown): asserts id is string {
  check(typeof id === 'string' && /^[ -~]{1,64}$/.test(id))
}

function record(value: unknown): StoredRecord {
  object(value)
  const { id, modified, sortindex, payload } = value
  recordId(id)
  check(typeof modified === 'number' && Number.isFinite(modified) && modified >= 0)
  check(typeof payload === 'string')
  if (sortindex === undefined) return { id, modified, payload }
  check(typeof sortindex === 'number' && Number.isSafeInteger(sortindex))
  return { id, modified, payload, sortindex }
}

function collection(name: string) {
  check(typeof name === 'string' && /^[\w.-]{1,32}$/.test(name) && name !== '.' && name !== '..')
  return '/storage/' + name
}

function offset(value: string) {
  check(/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)))
  return Number(value)
}

async function get(request: SyncRequest, path: string, signal?: AbortSignal, point = false) {
  signal?.throwIfAborted()
  const response = await request(path, { method: 'GET', cache: 'no-store', signal })
  signal?.throwIfAborted()
  if (point && response.status === 404) return { response, data: undefined }
  if (response.status === 412) throw new SyncConflictError()
  if (response.status !== 200) throw new Error(`Sync storage request failed (${response.status})`)
  const data: unknown = await response.json()
  signal?.throwIfAborted()
  return { response, data }
}

function accepted(data: unknown, ids: Set<string>): asserts data is Record<string, unknown> {
  object(data)
  const { success, failed } = data
  object(failed)
  check(Object.keys(failed).length === 0 && Array.isArray(success) && success.length === ids.size)
  for (const id of success) check(ids.delete(id))
}

export function createSyncStorage({ did, keyId, request }: SyncStorageOptions): Storage {
  check(did && keyId)
  return {
    async open(expected, { signal } = {}): Promise<Snapshot> {
      if (expected !== keyId) throw new Error('Sync key ID mismatch')
      const { response, data } = await get(request, '/info/collections', signal)
      object(data)
      const collections = new Map<string, number>()
      for (const [name, modified] of Object.entries(data)) {
        check(typeof modified === 'number' && Number.isFinite(modified) && modified >= 0)
        collections.set(name, modified)
      }
      const revision = response.headers.get('X-AT-Sync-Revision')
      if (!revision) throw new Error('Sync server did not provide a snapshot revision')
      const scope = crypto.randomUUID()
      const query = (params: Record<string, string>) =>
        '?' + new URLSearchParams({ revision, ...params })

      return {
        did,
        keyId,
        revision,
        collections,
        async page(name, { cursor, limit = 100, signal, after } = {}) {
          const path = collection(name)
          check(Number.isSafeInteger(limit) && limit > 0)
          if (after !== undefined)
            check(Number.isFinite(after) && after >= 0 && after <= Number.MAX_SAFE_INTEGER)
          const prefix = `${scope}:${name}:${after ?? ''}:`
          const params: Record<string, string> = {
            full: '1',
            sort: 'newest',
            limit: String(Math.min(limit, 100)),
          }
          if (after !== undefined) params.newer = String(after)
          if (cursor !== undefined) {
            check(cursor.startsWith(prefix))
            params.offset = String(offset(cursor.slice(prefix.length)))
          }
          const { response, data } = await get(request, path + query(params), signal)
          check(Array.isArray(data) && data.length <= Number(params.limit))
          const items = data.map(record)
          const next = response.headers.get('X-Weave-Next-Offset')
          if (next === null) return { items }
          check(offset(next) > Number(params.offset ?? 0))
          return { items, next: prefix + next }
        },
        async getMany(name, ids, { signal } = {}) {
          const path = collection(name)
          signal?.throwIfAborted()
          const result = new Map<string, StoredRecord>()
          const group: string[] = []
          async function flush() {
            const { data, response } = await get(
              request,
              path + query({ full: '1', ids: group.join(',') }),
              signal,
            )
            check(Array.isArray(data) && !response.headers.has('X-Weave-Next-Offset'))
            for (const value of data) {
              const row = record(value)
              check(group.includes(row.id) && !result.has(row.id))
              result.set(row.id, row)
            }
            group.length = 0
          }
          for (const id of new Set(ids)) {
            recordId(id)
            // The server splits ids after URL decoding; commas require a point read.
            if (id.includes(',')) {
              const url = `${path}/${encodeURIComponent(id)}${query({})}`
              const { data } = await get(request, url, signal, true)
              if (data !== undefined) {
                const row = record(data)
                check(row.id === id)
                result.set(id, row)
              }
            } else {
              group.push(id)
              if (group.length === 100) await flush()
            }
          }
          if (group.length) await flush()
          return result
        },
        async commit(batch) {
          check(batch[sealed] === true)
          if (batch.did !== did || batch.keyId !== keyId || batch.ifRevision !== revision)
            return { status: 'conflict' }
          const path = collection(batch.collection)
          const target = batch.targetId
          const ids = new Set<string>()
          const records = batch.records.map(({ id, payload, ttl }) => {
            recordId(id)
            check(typeof payload === 'string' && !ids.has(id))
            ids.add(id)
            return { id, payload, ttl }
          })
          check(ids.has(target) && ids.size <= 100)
          // Pinned requests reject the entire POST on any invalid record.
          // Neither a lost response nor an incomplete receipt is safe to retry.
          let published: Response
          try {
            published = await request(path + query({}), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(records),
            })
          } catch {
            return { status: 'unknown' }
          }
          if (published.status === 412) return { status: 'conflict' }
          if (published.status >= 400 && published.status < 500 && published.status !== 408)
            throw new Error(`Sync storage request failed (${published.status})`)
          if (published.status !== 200) return { status: 'unknown' }
          try {
            const result: unknown = await published.json()
            accepted(result, ids)
            check(
              typeof result.modified === 'number' &&
                Number.isFinite(result.modified) &&
                result.modified > 0,
            )
            return { status: 'committed', id: target }
          } catch {
            return { status: 'unknown' }
          }
        },
      }
    },
  }
}
