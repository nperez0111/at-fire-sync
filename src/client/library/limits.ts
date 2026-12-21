import { payloadLimit, storedRecord } from '../../../packages/client/wire.ts'

// These limits apply only to cached snapshots, never to live reads.
export const maxRecords = 50_000
export const maxBytes = 16 * 1024 * 1024

export function cachedRecord(value: unknown, maximum: number) {
  const row = storedRecord(value)
  if (row.modified > maximum || row.payload.length > payloadLimit)
    throw Error('Invalid library cache')
  return row
}
