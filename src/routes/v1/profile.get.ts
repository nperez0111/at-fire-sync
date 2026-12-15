import { handler } from '../../http/handler.ts'
import { displayName } from '../../account/handle.ts'
import { check } from '../../core/validation.ts'
import { profile } from '../../firefox/identity.ts'
import { requireAccess } from '../../firefox/auth.ts'

export default handler(async (ctx) => {
  const { did, mobile, token } = await requireAccess(ctx)
  check(token.scope.includes('profile'), 403)
  return {
    ...profile(did),
    displayName: await displayName(ctx, did),
    avatar: mobile ? ctx.origin + '/mark.svg' : null,
    avatarDefault: true,
  }
})
