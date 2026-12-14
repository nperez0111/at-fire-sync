import { check } from '../core/validation.ts'
import { locked } from '../core/lock.ts'
import { checkLink } from '../firefox/link.ts'
import type { RequestContext } from '../http/context.ts'
import { verifyGeneration } from '../space/generation.ts'
import { encoded, label, envelope, openPasskeys } from '../space/passkeys.ts'
import { object } from '../space/snapshot.ts'
import { isPersonal, ref } from '../space/personal.ts'
import { checkPage } from './page-binding.ts'

export function passkey(ctx: RequestContext, action: 'load' | 'save' | 'remove' | 'rename') {
  const { did, browser } = checkPage(ctx)
  const { db, req, origin } = ctx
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
      if (action === 'load') {
        const space = await call('getSpace', { space: ref(did) }, 'SpaceNotFound')
        current()
        if (space === null) return { did, entries: [] }
        check(isPersonal(space, did), 403)
      } else {
        await verifyGeneration(call, did, data.kid, data.proof, 'existing')
      }

      const { entries, commit } = await openPasskeys(call, did, origin)
      current()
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
      await commit()
      return { ok: true }
    }),
  )
}
