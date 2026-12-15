import { check, Failure } from '../core/validation.ts'
import { keys } from '../core/keys.ts'
import { hash, random } from '../core/crypto.ts'
import { now } from '../core/time.ts'
import { type Store } from '../core/store.ts'
import type { Context } from '../http/context.ts'
import { index, parseRecords, type Update } from './records.ts'
import type { Space } from './execute.ts'
import { limits } from './limits.ts'

type Pending = {
  expires: number
  revision: string
  updates: Record<string, Update>
  records: number
  bytes: number
}

export function batchRevision(revision: string, modified: number) {
  return `${revision}:${modified}`
}

// Read the pending batch once under the account lock. A commit must open
// pages for earlier uploads too, including when its own POST body is [].
export async function upload(
  c: Context,
  user: { did: string; kid: string },
  name: string,
  id: string,
) {
  let input: ReturnType<typeof parseRecords>
  try {
    input = parseRecords(c, id, name)
  } catch (error) {
    // Report bad input only after evaluating the resource preconditions.
    if (error instanceof Failure) return { error }
    throw error
  }
  const { batch, records, commit } = input
  const namespace = hash(user.did + ':' + user.kid)
  const owner = keys.batch(hash(user.did), '')
  const fresh = batch === '' || batch === 'true'
  const token = fresh ? random() : batch
  const batchKey = token ? `${owner}${namespace}:${name}:${token}` : ''
  const pending: Pending | undefined =
    !fresh && token && /^[0-9a-f]{64}$/.test(token) ? await c.db.get(batchKey) : undefined
  const updates = { ...pending?.updates }
  for (const b of records) updates[index(b.id)] = { ...updates[index(b.id)], ...b }
  // An empty batch can still commit; a plain empty POST is a no-op.
  const publish = batch === null ? records.length > 0 : !!commit && (fresh || !!pending)
  return { input, updates, token, batchKey, owner, fresh, pending, publish }
}

export async function prepareBatch(
  db: Store,
  store: Space,
  request: Awaited<ReturnType<typeof upload>>,
) {
  const { input, updates, token, batchKey, owner, fresh } = request
  check(input)
  if (token === null) return { updates, batchKey }
  const revision = batchRevision(store.revision, store.state.modified)
  const pending = fresh
    ? { expires: now() + 7200, revision, records: 0, bytes: 0 }
    : request.pending
  check(pending && Number.isSafeInteger(pending.expires) && pending.expires > now())
  check(pending.revision === revision, 412)
  const { records, success, bytes, commit } = input
  const totalRecords = pending.records + records.length
  const totalBytes = pending.bytes + bytes
  check(totalRecords <= limits.max_total_records && totalBytes <= limits.max_total_bytes, 413)
  if (!commit) {
    const value = {
      expires: pending.expires,
      revision,
      updates,
      records: totalRecords,
      bytes: totalBytes,
    }
    if (fresh) check(await db.reserveBatch(batchKey, owner, value), 429)
    else await db.set(batchKey, value, pending.expires - now())
    return { accepted: { batch: token, success, failed: {} } }
  }
  return { updates, batchKey }
}
