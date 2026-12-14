import { check, hash, locked } from '../core/shared.ts'
import { checkLink } from '../firefox/link.ts'
import type { RequestContext } from '../http/handler.ts'
import { verifyGeneration } from './recovery.ts'
import type { Call } from './remote.ts'
import { object } from './snapshot.ts'
import { collection, personal, ref } from './spaces.ts'

function encoded(value: unknown, min: number, max = min) {
  if (typeof value !== 'string' || value.length > Math.ceil((max * 4) / 3)) return false
  const bytes = Buffer.from(value, 'base64url')
  return bytes.length >= min && bytes.length <= max && bytes.toString('base64url') === value
}

function envelope(value: any, status: number) {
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

function label(value: unknown, status: number) {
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

export function initialBackup(origin: string, did: string, data: any) {
  check(object(data, ['did', 'envelope']) && data.did === did, 403)
  return {
    rkey: 'passkey-' + hash(origin),
    value: {
      $type: collection,
      version: 2,
      entries: [{ name: 'First passkey', envelope: envelope(data.envelope, 400) }],
    },
  }
}

export async function confirmBackup(
  call: Call,
  did: string,
  backup: ReturnType<typeof initialBackup>,
) {
  const record = await call(
    'getRecord',
    {
      space: ref(did),
      repo: did,
      collection,
      rkey: backup.rkey,
    },
    'RecordNotFound',
  )
  const expected = backup.value.entries[0].envelope
  const stored = readEntries(record).find((e) => e.envelope.id === expected.id)?.envelope
  check(
    stored &&
      stored.salt === expected.salt &&
      stored.iv === expected.iv &&
      stored.ciphertext === expected.ciphertext,
    409,
  )
}

export function passkey(ctx: RequestContext, action: 'load' | 'save' | 'remove' | 'rename') {
  const { db, did, browser, req, origin } = ctx
  check(did && browser && req.headers.origin === origin, 403)
  check(req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json')
  const data = JSON.parse(ctx.body)
  if (action === 'load') check(object(data, []))
  else {
    check(
      object(data, [
        'did',
        'kid',
        'proof',
        action === 'save' ? 'envelope' : 'id',
        action === 'remove' ? 'confirmLast' : 'name',
      ]),
    )
    check(data.did === did, 403)
    if (action !== 'remove') data.name = label(data.name, 400)
    else check(typeof data.confirmLast === 'boolean')
    if (action === 'save') envelope(data.envelope, 400)
    else check(encoded(data.id, 1, 1023))
  }

  const current = () => {
    check(db.get('browser:' + browser) === did, 403)
    check(!db.get('reset-pending:' + did), 409)
    if (action !== 'load') check(checkLink(db, did, origin, data.kid, data.proof)?.did === did, 409)
  }

  return locked('link:' + did, () =>
    locked('sync:' + did, async () => {
      current()
      const call = await ctx.getRemote(ctx.oauth, did)
      const repo = { space: ref(did), repo: did }
      const key = { collection, rkey: 'passkey-' + hash(origin) }
      if (action === 'load') {
        const space = await call('getSpace', { space: repo.space }, 'SpaceNotFound')
        current()
        if (space === null) return { did, entries: [] }
        await personal(async () => space, did)
      } else {
        // Login may bootstrap an empty Space. Wrapping must only verify an existing marker.
        const readOnly: Call = async (op, args, missing) => {
          check(op === 'getSpace' || op === 'getRecord', 409)
          const result = await call(op, args, missing)
          if (args.rkey === 'generation') check(result !== null, 409)
          return result
        }
        await verifyGeneration(readOnly, did, data.kid, data.proof)
      }

      const record = await call('getRecord', { ...repo, ...key }, 'RecordNotFound')
      current()
      const entries = readEntries(record)
      if (action === 'load') return { did, entries }
      if (action === 'save') {
        entries.push({ name: data.name, envelope: data.envelope })
      } else {
        const index = entries.findIndex((entry) => entry.envelope.id === data.id)
        check(index !== -1, 409)
        if (action === 'rename') entries[index].name = data.name
        else {
          // Check the live count under the lock, not the count seen by the settings page.
          check(entries.length > 1 || data.confirmLast === true, 409)
          entries.splice(index, 1)
        }
      }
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
      return { ok: true }
    }),
  )
}
