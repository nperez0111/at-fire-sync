import { handler } from '../../http/handler.ts'
import { displayName } from '../../account/settings.ts'
import { check } from '../../core/validation.ts'
import { profile } from '../../firefox/identity.ts'
import { requireAccess } from '../../firefox/resources.ts'

export default handler(async (ctx) => {
  const { did, mobile, token } = requireAccess(ctx)
  check(token.scope.includes('profile'), 403)
  return {
    ...profile(did),
    displayName: await displayName(ctx, did),
    avatar: mobile ? ctx.origin + '/mark.svg' : null,
    avatarDefault: true,
  }
})
