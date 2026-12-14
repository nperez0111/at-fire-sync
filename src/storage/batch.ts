import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { now } from '../core/time.ts'
import { type Store } from '../core/store.ts'
import { index, size, type parseRecords, type Update } from './records.ts'
import type { SyncStore } from './snapshot.ts'
import { limits } from './limits.ts'

type Pending = {
  expires: number
  revision: string
  updates: Record<string, Update>
  records?: number
  bytes?: number
}

function reserve(db: Store, batchKey: string, owner: string, value: Pending) {
  // Check capacity and reserve the slot atomically, across key generations.
  const result = db.db
    .prepare(`INSERT INTO kv(k,v,expires)
            SELECT ?,?,? WHERE (SELECT count(*) FROM kv WHERE k GLOB ? AND expires>?) < 8
            AND (SELECT count(*) FROM kv WHERE k GLOB 'batch:*' AND expires>?) < 128`)
    .run(
      batchKey,
      db.vault.seal(batchKey, JSON.stringify(value)),
      value.expires,
      owner + '*',
      now(),
      now(),
    )
  check(result.changes === 1, 429)
}

export function prepareBatch(
  db: Store,
  store: SyncStore,
  namespace: string,
  name: string,
  { records, success, bytes, batch, commit }: ReturnType<typeof parseRecords>,
) {
  if (batch === null) {
    const updates: Record<string, Update> = {}
    for (const row of records) updates[index(row.id)] = row
    return { updates, batchKey: '' }
  }
  const fresh = batch === '' || batch === 'true'
  const token = fresh ? random() : batch
  check(/^[0-9a-f]{64}$/.test(token))
  const owner = `batch:${hash(store.owner ?? namespace)}:`
  const batchKey = `${owner}${namespace}:${name}:${token}`
  const revision = `${store.revision ?? ''}:${store.state.modified}`
  const pending: Pending = fresh
    ? { expires: now() + 7200, updates: {}, revision }
    : db.get(batchKey)
  check(pending && Number.isSafeInteger(pending.expires) && pending.expires > now())
  check(pending.revision === revision, 412)
  const updates = { ...pending.updates }
  const totalRecords = (pending.records ?? Object.keys(updates).length) + records.length
  const totalBytes = (pending.bytes ?? size(Object.values(updates))) + bytes
  check(totalRecords <= limits.max_total_records && totalBytes <= limits.max_total_bytes, 413)
  for (const b of records) updates[index(b.id)] = { ...updates[index(b.id)], ...b }
  if (!commit) {
    const value = {
      expires: pending.expires,
      revision,
      updates,
      records: totalRecords,
      bytes: totalBytes,
    }
    if (fresh) reserve(db, batchKey, owner, value)
    else db.set(batchKey, value, pending.expires - now())
    return { accepted: { batch: token, success, failed: {} } }
  }
  return { updates, batchKey }
}
