import { Store } from '../core/store.ts'
import { maintain } from '../core/maintenance.ts'
import { https } from '../core/validation.ts'
import { oauthClient } from '../oauth/client.ts'
import { scope } from '../space/personal.ts'
import { remote } from '../space/remote.ts'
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
  render(content, 'dashboard')
}

export async function createService({ maintenance = true } = {}) {
  // Nitro's dev worker inherits the mask from Vite and cannot change it.
  if (process.umask() !== 0o077) process.umask(0o077)
  if (!process.env.ORIGIN) throw new Error('Set ORIGIN to the public HTTPS origin of AT Fire Sync.')
  const origin = https(process.env.ORIGIN)
  const { DATABASE_URL } = process.env
  if (DATABASE_URL !== undefined && !/^postgres(?:ql)?:\/\//.test(DATABASE_URL))
    throw new Error('DATABASE_URL must be a PostgreSQL connection URL.')
  const path = DATABASE_URL ?? (process.env.DB || 'unified.sqlite')
  const db = new Store(path)
  let oauth
  try {
    await db.init()
    oauth = await oauthClient(db, origin, scope)
  } catch (error) {
    await db.close()
    throw error
  }
  warmDashboard()
  if (maintenance) setInterval(() => maintain(db, path), 60000).unref()
  return {
    getRemote: (client: Parameters<typeof remote>[0], did: string) =>
      remote(client, did, db.lockSignal()),
    db,
    origin,
    scope,
    oauth,
  }
}
export type Service = Awaited<ReturnType<typeof createService>>
let instance: Promise<Service> | undefined
export function service() {
  return (instance ??= createService().catch((error) => {
    instance = undefined
    throw error
  }))
}
