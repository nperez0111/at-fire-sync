import { maxPayloadBytes } from '../space/snapshot.ts'
export const limits = {
  max_request_bytes: 2700000,
  max_record_payload_bytes: maxPayloadBytes,
  max_post_records: 100,
  max_post_bytes: 1048576,
  max_total_records: 1000,
  max_total_bytes: 2097152,
} as const
