import { handler } from '../../http/handler.ts'

export default handler(({ origin }) => ({
  auth_server_base_url: origin,
  oauth_server_base_url: origin,
  profile_server_base_url: origin,
  sync_tokenserver_base_url: origin,
}))
