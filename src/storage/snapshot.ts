import { check } from '../core/shared.ts'
import { limits } from './limits.ts'

export type Item = {
  id: string
  payload: string
  modified: number
  sortindex?: number
  expires?: number
}
export type Snapshot = {
  modified: number
  collections: Record<string, { modified: number; items: Record<string, Item> }>
}

export type Collection = Snapshot['collections'][string]
export type SyncStore = {
  state: Snapshot
  owner?: string
  revision?: string
  commit: () => Promise<void>
}

export function object(value: unknown, allowed?: string[]) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (!allowed || Object.keys(value).every((key) => allowed.includes(key)))
  )
}
export function timestamp(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 100
}
export function parse(data: string) {
  try {
    return JSON.parse(data)
  } catch {
    check(false, 503)
  }
}
export function decode(data: string): Snapshot {
  const raw = Buffer.from(data, 'base64')
  check(raw.toString('base64') === data, 503)
  return validate(parse(raw.toString()))
}
export function validate(state: Snapshot) {
  check(
    object(state, ['modified', 'collections']) &&
      timestamp(state.modified) &&
      object(state.collections),
    503,
  )
  for (const [name, col] of Object.entries(state.collections)) {
    check(
      /^:[\w.-]{1,32}$/.test(name) &&
        object(col, ['modified', 'items']) &&
        timestamp(col.modified) &&
        col.modified <= state.modified &&
        object(col.items),
      503,
    )
    for (const [key, row] of Object.entries(col.items)) {
      check(
        object(row, ['id', 'modified', 'payload', 'sortindex', 'expires']) &&
          typeof row.id === 'string' &&
          /^[ -~]{1,64}$/.test(row.id) &&
          key === ':' + row.id &&
          timestamp(row.modified) &&
          row.modified <= col.modified &&
          typeof row.payload === 'string' &&
          Buffer.byteLength(row.payload) <= limits.max_record_payload_bytes &&
          (row.sortindex === undefined ||
            (Number.isInteger(row.sortindex) && Math.abs(row.sortindex) <= 999999999)) &&
          (row.expires === undefined || timestamp(row.expires)),
        503,
      )
    }
  }
  return state
}
