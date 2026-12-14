import { Store } from '../core/store.ts'
import { https } from '../core/validation.ts'
import { now } from '../core/time.ts'
import { oauthClient } from '../oauth/client.ts'
import { scope, remote } from '../storage/spaces.ts'
import { dashboard } from '../ui/settings.tsx'
import { render } from '../http/render.ts'

function warmDashboard() {
  const content = dashboard({
    name: 'Firefox Sync',
    did: 'did:example:warmup',
    welcome: false,
    linked: true,
    clientsFirst: false,
    devices: [{ id: 'desktop', name: 'Desktop', authorized: true, activity: 1 }],
    status: {
      lastSuccess: 1,
      collections: { tabs: { count: 1, bytes: 1536, modified: 1 } },
    },
  })
  render(content, '', 200, { dashboard: true })
}

export async function createService() {
  process.umask(0o077)
  if (process.env.SERVICE && process.env.SERVICE !== 'unified')
    throw new Error('Split deployments are no longer supported. Use one ORIGIN and database.')
  const origin = https(process.env.ORIGIN!)
  const db = new Store(process.env.DB || 'unified.sqlite')
  const oauth = await oauthClient(db, origin, scope, process.env.OAUTH_KEY_FILE)
  warmDashboard()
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
