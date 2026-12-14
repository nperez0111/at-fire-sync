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

export function initialBackup(origin: string, did: string, data: any) {
  check(object(data, ['did', 'envelope']) && data.did === did, 403)
  return {
    rkey: 'passkey-' + hash(origin),
    value: { $type: collection, version: 1, envelope: envelope(data.envelope, 400) },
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
  const stored = envelope(record?.value?.envelope, 503)
  check(record.value.$type === collection && record.value.version === 1, 503)
  for (const field of Object.keys(backup.value.envelope)) {
    check(stored[field] === backup.value.envelope[field], 409)
  }
}

export function passkey(ctx: RequestContext, action: 'load' | 'save' | 'remove') {
  const { db, did, browser, req, origin } = ctx
  check(did && browser && req.headers.origin === origin, 403)
  check(req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json')
  const data = JSON.parse(ctx.body)
  if (action === 'load') check(object(data, []))
  else {
    check(object(data, ['did', 'kid', 'proof', action === 'save' ? 'envelope' : 'id']))
    check(data.did === did, 403)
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
        if (space === null) return { did, envelope: null }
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
      let stored = null
      if (record !== null) {
        const value = record?.value
        check(
          object(value, ['$type', 'version', 'envelope']) &&
            value.$type === collection &&
            value.version === 1,
          503,
        )
        stored = envelope(value.envelope, 503)
      }
      if (action === 'load') return { did, envelope: stored }
      check(action === 'save' ? !stored : stored?.id === data.id, 409)
      const write =
        action === 'save'
          ? {
              $type: 'com.atproto.space.applyWrites#create',
              ...key,
              value: { $type: collection, version: 1, envelope: data.envelope },
            }
          : { $type: 'com.atproto.space.applyWrites#delete', ...key }
      await call('applyWrites', { ...repo, writes: [write] })
      return { ok: true }
    }),
  )
}
