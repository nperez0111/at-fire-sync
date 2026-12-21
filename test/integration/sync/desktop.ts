import { sessionKeys } from '../../../src/core/crypto.ts'
import { desktopClient } from '../../../src/firefox/identity.ts'
import { type browserPost, result, type testApp } from '../../support/app.ts'

export async function storageToken(
  app: ReturnType<typeof testApp>,
  post: ReturnType<typeof browserPost>,
  kid: string,
  verifier: string,
  { code, sessionToken }: { code: string; sessionToken: string },
) {
  const access = await post(
    '/v1/oauth/token',
    {
      client_id: desktopClient,
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
    },
    'Bearer fxs_' + sessionKeys(sessionToken).id,
  )
  return result(
    await app.request('/1.0/sync/1.5', {
      headers: { authorization: 'Bearer ' + access.access_token, 'x-keyid': kid },
    }),
  )
}
