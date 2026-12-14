import { Store, https, now } from '../core/shared.ts'
import { oauthClient } from '../oauth/client.ts'
import { scope, remote } from '../storage/spaces.ts'
import { indexLegacyGrants } from '../account/registry.ts'

export async function createService() {
  process.umask(0o077)
  if (process.env.SERVICE && process.env.SERVICE !== 'unified')
    throw new Error('Split deployments are no longer supported. Use one ORIGIN and database.')
  const origin = https(process.env.ORIGIN!)
  const db = new Store(process.env.DB || 'unified.sqlite')
  indexLegacyGrants(db)
  const oauth = await oauthClient(db, origin, scope, process.env.OAUTH_KEY_FILE)
  setInterval(() => db.db.prepare('DELETE FROM kv WHERE expires<=?').run(now()), 60000).unref()
  return {
    getRemote: remote,
    db,
    origin,
    scope,
    oauth,
  }
}
export type Service = Awaited<ReturnType<typeof createService>>
let instance: Promise<Service> | undefined
export function service() {
  return (instance ??= createService())
}
