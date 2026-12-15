import { keys } from '../core/keys.ts'
import * as v from 'valibot'
import { check, jsonObject, parse } from '../core/validation.ts'
import { checkLink } from '../firefox/link.ts'
import type { RequestContext } from '../http/context.ts'
import { verifyGeneration } from '../space/generation.ts'
import { credentialId, label, envelope, openPasskeys } from '../space/passkeys.ts'
import { isPersonal, ref } from '../space/personal.ts'
import { checkPage } from './page-binding.ts'

const link = { did: v.string(), kid: v.string(), proof: v.string() }
const request = v.variant('action', [
  v.object({ action: v.literal('load'), data: v.pipe(jsonObject, v.strictObject({})) }),
  v.object({ action: v.literal('save'), data: v.strictObject({ ...link, name: label, envelope }) }),
  v.object({
    action: v.literal('rename'),
    data: v.strictObject({ ...link, id: credentialId, name: label }),
  }),
  v.object({
    action: v.literal('remove'),
    data: v.strictObject({ ...link, id: credentialId, confirmLast: v.boolean() }),
  }),
])

export async function passkey(
  ctx: RequestContext,
  operation: v.InferInput<typeof request>['action'],
) {
  const { did, browser } = await checkPage(ctx)
  const { db, req, origin } = ctx
  check(req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json')
  const { action, data } = parse(request, { action: operation, data: JSON.parse(ctx.body) })
  if (action !== 'load') check(data.did === did, 403)

  const current = async () => {
    check((await db.get(keys.browser(browser))) === did, 403)
    check(!(await db.get(keys.resetPending(did))), 409)
    if (action !== 'load')
      check((await checkLink(db, did, origin, data.kid, data.proof))?.did === did, 409)
  }

  return db.locked(keys.link(did), () =>
    db.locked('sync:' + did, async () => {
      await current()
      const call = await ctx.getRemote(ctx.oauth, did)
      let verified
      if (action === 'load') {
        const space = await call('getSpace', { space: ref(did) }, 'SpaceNotFound')
        await current()
        if (space === null) return { did, entries: [] }
        check(isPersonal(space, did), 403)
      } else {
        verified = await verifyGeneration(call, did, data.kid, data.proof, 'existing')
      }

      const { entries, commit } = await openPasskeys(call, did, origin, verified)
      await current()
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
