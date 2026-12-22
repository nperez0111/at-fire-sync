// Only the desktop image builds this entry. Both external requests and Nuxt's
// internal SSR requests must see the same offline account and Space.
import { useNitroApp, useNitroHooks } from 'nitro/app'
import type { Service } from '../../../src/app/service.ts'
import { remote } from '../../../src/space/remote.ts'
import { scope } from '../../../src/space/personal.ts'

export function mount(db: Service['db'], origin: string, { oauth }: Pick<Service, 'oauth'>) {
  const app = useNitroApp()
  const service: Service = {
    db,
    origin,
    oauth,
    scope,
    signups: null,
    getRemote: (client, did) => remote(client, did, db.lockSignal()),
  }
  useNitroHooks().hook('request', (event) => {
    event.req.context ??= {}
    event.req.context.service = service
  })
  return {
    async request(path: string, init?: RequestInit) {
      return app.fetch(new Request(new URL(path, origin), init))
    },
  }
}
