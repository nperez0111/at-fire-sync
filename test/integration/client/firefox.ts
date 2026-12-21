import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import type { StoredRecord } from '../../../packages/client/types.ts'

export function pair(key: Buffer) {
  return [key.subarray(0, 32).toString('base64'), key.subarray(32).toString('base64')]
}

// Generate Firefox records independently of the SDK's Web Crypto implementation.
export function seal(key: Buffer, id: string, value: unknown, iv = randomBytes(16)) {
  const cipher = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
  const clear = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))
  const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()]).toString('base64')
  const hmac = createHmac('sha256', key.subarray(32)).update(ciphertext).digest('hex')
  const payload = JSON.stringify({ ciphertext, IV: iv.toString('base64'), hmac })
  return { id, modified: 1, payload }
}

export type Payload = { id: string; [field: string]: unknown }

export function record(key: Buffer, value: Payload, modified = 1): StoredRecord {
  return { ...seal(key, value.id, value), modified }
}

// Initial Space state, with each collection at its newest record's timestamp.
export function snapshot(rows: Record<string, (StoredRecord & { expires?: number })[]>) {
  const collections = Object.fromEntries(
    Object.entries(rows).map(([name, records]) => {
      const modified = Math.max(0, ...records.map((row) => row.modified))
      const items = Object.fromEntries(records.map((row) => [':' + row.id, row]))
      return [':' + name, { modified, items }] as const
    }),
  )
  const modified = Math.max(0, ...Object.values(collections).map((c) => c.modified))
  return { modified, collections }
}
