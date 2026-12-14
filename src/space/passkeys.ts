import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { object } from './snapshot.ts'
import { collection, ref } from './personal.ts'
import type { Call } from './remote.ts'

export function encoded(value: unknown, min: number, max = min) {
  if (typeof value !== 'string' || value.length > Math.ceil((max * 4) / 3)) return false
  const bytes = Buffer.from(value, 'base64url')
  return bytes.length >= min && bytes.length <= max && bytes.toString('base64url') === value
}

export function envelope(value: any, status: number) {
  check(
    object(value, ['id', 'salt', 'iv', 'ciphertext']) &&
      encoded(value.id, 1, 1023) &&
      encoded(value.salt, 32) &&
      encoded(value.iv, 12) &&
      encoded(value.ciphertext, 116),
    status,
  )
  return value
}

const limit = 10
type Entry = {
  name: string
  envelope: { id: string; salt: string; iv: string; ciphertext: string }
}

export function label(value: unknown, status: number) {
  check(
    typeof value === 'string' &&
      value.trim().length > 0 &&
      value.length <= 48 &&
      !/[\p{Cc}\p{Cf}]/u.test(value),
    status,
  )
  return value.trim()
}

function checkList(entries: Entry[], status: number) {
  const ids = new Set(entries.map((entry) => entry.envelope.id))
  const names = new Set(entries.map((entry) => entry.name.toLowerCase()))
  check(
    entries.length <= limit && ids.size === entries.length && names.size === entries.length,
    status,
  )
}

function readEntries(record: any): Entry[] {
  if (record === null) return []
  const value = record?.value
  check(
    object(value, ['$type', 'version', 'entries']) &&
      value.$type === collection &&
      value.version === 2 &&
      Array.isArray(value.entries) &&
      value.entries.length > 0 &&
      value.entries.length <= limit,
    503,
  )
  const entries: Entry[] = []
  for (const entry of value.entries) {
    check(object(entry, ['name', 'envelope']), 503)
    entries.push({ name: label(entry.name, 503), envelope: envelope(entry.envelope, 503) })
  }
  checkList(entries, 503)
  return entries
}

export async function openPasskeys(call: Call, did: string, origin: string) {
  const repo = { space: ref(did), repo: did }
  const key = { collection, rkey: 'passkey-' + hash(origin) }
  const record = await call('getRecord', { ...repo, ...key }, 'RecordNotFound')
  const entries = readEntries(record)
  async function commit() {
    checkList(entries, 409)
    const write = entries.length
      ? {
          $type:
            record === null
              ? 'com.atproto.space.applyWrites#create'
              : 'com.atproto.space.applyWrites#update',
          ...key,
          value: { $type: collection, version: 2, entries },
        }
      : { $type: 'com.atproto.space.applyWrites#delete', ...key }
    await call('applyWrites', { ...repo, writes: [write] })
  }
  return { entries, commit }
}
