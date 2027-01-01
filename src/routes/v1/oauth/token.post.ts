import * as v from 'valibot'
import { AuthFailure, json, jsonObject, parse } from '../../../core/validation.ts'
import { desktopClient, isNativeClient } from '../../../firefox/identity.ts'
import { handler } from '../../../http/handler.ts'
import { desktopToken } from '../../../firefox/desktop.ts'
import { mobileToken } from '../../../firefox/mobile-grants.ts'

export default handler(async (ctx) => {
  const data = parse(v.pipe(json, jsonObject), ctx.body)
  const mobile = isNativeClient(data.client_id)
  try {
    return await (mobile ? mobileToken(ctx.db, data) : desktopToken(ctx, data))
  } catch (error) {
    if (error instanceof AuthFailure) {
      // Desktop session authentication can fail before the grant schema is checked.
      if (mobile && data.grant_type === 'refresh_token') error.grantType = 'refresh_token'
      if (data.client_id === desktopClient && data.grant_type === 'fxa-credentials')
        error.grantType = 'fxa-credentials'
      if ((mobile || data.client_id === desktopClient) && data.grant_type === 'authorization_code')
        error.grantType = 'authorization_code'
    }
    throw error
  }
})
