import * as v from 'valibot'
import { check, parse } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { collection, ref } from './personal.ts'
import type { Call } from './remote.ts'

function encoded(min: number, max = min) {
  return v.pipe(
    v.string(),
    v.maxLength(Math.ceil((max * 4) / 3)),
    v.check((value) => {
      const bytes = Buffer.from(value, 'base64url')
      return bytes.length >= min && bytes.length <= max && bytes.toString('base64url') === value
    }),
  )
}

const limit = 10
export const credentialId = encoded(1, 1023)
export const envelope = v.strictObject({
  id: credentialId,
  salt: encoded(32),
  iv: encoded(12),
  ciphertext: encoded(116),
})
export const label = v.pipe(
  v.string(),
  v.maxLength(48),
  v.regex(/^[^\p{Cc}\p{Cf}]*$/u),
  v.trim(),
  v.nonEmpty(),
)
const entry = v.strictObject({ name: label, envelope })
type Entry = v.InferOutput<typeof entry>
const backup = v.strictObject({
  $type: v.literal(collection),
  version: v.literal(2),
  entries: v.pipe(v.array(entry), v.nonEmpty(), v.maxLength(limit)),
})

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
  const { entries } = parse(backup, record?.value, 503)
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
