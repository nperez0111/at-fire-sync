import { check, Failure } from '../core/validation.ts'
import { keys } from '../core/keys.ts'
import { hash, random } from '../core/crypto.ts'
import { now } from '../core/time.ts'
import type { BatchVersion, Store } from '../core/store.ts'
import type { Context } from '../http/context.ts'
import { index, parseRecords, type Update } from './records.ts'
import type { Space } from './execute.ts'
import { limits } from './limits.ts'

type Pending = BatchVersion & {
  updates: Record<string, Update>
  records: number
  bytes: number
}

export function batchRevision(revision: string, modified: number) {
  return `${revision}:${modified}`
}

// This optimistic read determines which pages to open. Never silently rebase
// onto a concurrent append: its pages may be absent from the opened Space.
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
  db.lockSignal()
  if (token === null) return { updates, batchKey }
  const revision = batchRevision(store.revision, store.state.modified)
  const pending = request.pending
  if (!fresh) {
    check(pending && pending.owner === owner && pending.version)
    check(Number.isSafeInteger(pending.expires) && pending.expires > now())
    check(pending.revision === revision, 412)
  }
  const { records, success, bytes, commit } = input
  // A retry must reproduce the final POST, not add another chunk. Rotate
  // the version even on retry so a late cleanup cannot delete its seal.
  const seal = commit ? hash(JSON.stringify(records)) : undefined
  if (pending?.seal) check(pending.seal === seal, 412)
  const totalRecords = (pending?.records ?? 0) + (pending?.seal ? 0 : records.length)
  const totalBytes = (pending?.bytes ?? 0) + (pending?.seal ? 0 : bytes)
  check(totalRecords <= limits.max_total_records && totalBytes <= limits.max_total_bytes, 413)
  const expected = {
    owner,
    revision,
    expires: pending?.expires ?? now() + 7200,
    version: random(),
    seal,
  }
  const value: Pending = {
    ...expected,
    updates: pending?.seal ? pending.updates : updates,
    records: totalRecords,
    bytes: totalBytes,
  }
  if (pending) check(await db.compareBatch(batchKey, pending, value), 412)
  else check(await db.reserveBatch(batchKey, owner, value), 429)
  db.lockSignal()
  check(expected.expires > now())
  if (!commit) {
    return { accepted: { batch: token, success, failed: {} } }
  }
  return {
    updates: value.updates,
    batchKey,
    cleanup: async () => {
      await db.compareBatch(batchKey, expected)
    },
  }
}
