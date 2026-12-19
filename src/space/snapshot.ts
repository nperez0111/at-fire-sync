import * as v from 'valibot'
import { check, jsonObject } from '../core/validation.ts'

export const maxPayloadBytes = 262144
export const recordId = v.pipe(v.string(), v.regex(/^[ -~]{1,64}$/))
export const sortIndex = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(-999999999),
  v.maxValue(999999999),
)
export const timestamp = v.pipe(
  v.number(),
  v.minValue(0),
  v.maxValue(Number.MAX_SAFE_INTEGER / 100),
)

// Check every source key before record() can skip reserved JS property names.
function indexed<T extends v.GenericSchema>(pattern: RegExp, value: T) {
  return v.pipe(
    jsonObject,
    v.check((map) => Object.keys(map).every((key) => pattern.test(key))),
    v.record(v.string(), value),
  )
}

export const item = v.strictObject({
  id: recordId,
  payload: v.pipe(
    v.string(),
    v.check((s) => Buffer.byteLength(s) <= maxPayloadBytes),
  ),
  modified: timestamp,
  sortindex: v.optional(sortIndex),
  expires: v.optional(timestamp),
})

export function snapshotSchema<
  T extends v.GenericSchema<{ modified: number }, { modified: number }>,
>(collection: T) {
  return v.pipe(
    v.strictObject({ modified: timestamp, collections: indexed(/^:[\w.-]{1,32}$/, collection) }),
    v.check(({ modified, collections }) =>
      Object.values(collections).every((col) => col.modified <= modified),
    ),
  )
}

const snapshot = snapshotSchema(
  v.pipe(
    v.strictObject({ modified: timestamp, items: indexed(/^:/, item) }),
    v.check(({ modified, items }) =>
      Object.entries(items).every(([key, row]) => key === ':' + row.id && row.modified <= modified),
    ),
  ),
)

export type Item = v.InferOutput<typeof item>
export type Snapshot = v.InferOutput<typeof snapshot>
export type Collection = Snapshot['collections'][string]
// A selection names a single collection (without the internal ':' prefix).
// Only explicit IDs load rows. Use stream for ranges, omit selection for a full snapshot.
export type Selection = {
  stream?: boolean
  info?: string
  collection?: string
  ids?: string[]
  time?: number
  /** Reject if TTL expiry has shifted this collection since a pinned read. */
  pinnedAt?: number
  /** Browser views can pin a fixed set of interdependent collections. */
  revisionCollections?: readonly string[]
  clear?: boolean
  readOnly?: boolean
  beforeLoad?: (modified: number, revision: string, globalModified: number) => boolean
}
export type Summary = {
  bytes: number
  collections: Record<string, { count: number; bytes: number; modified: number }>
}

function isSnapshot(value: unknown): value is Snapshot {
  return v.is(snapshot, value)
}

export function validate(state: unknown) {
  // Keep the original field order: chunk digests depend on the serialized bytes.
  check(isSnapshot(state), 503)
  return state
}
