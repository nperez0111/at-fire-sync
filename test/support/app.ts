import { readdirSync } from 'node:fs'
import { H3 } from 'h3'
import pages from '../../src/middleware/pages.ts'
import { remote } from '../../src/space/remote.ts'
import { scope } from '../../src/space/personal.ts'
import type { Service } from '../../src/app/service.ts'
import { Failure } from '../../src/core/validation.ts'
import { hash, random } from '../../src/core/crypto.ts'
import { pageBinding } from '../../src/account/page-binding.ts'
import { type Store } from '../../src/core/store.ts'
import { createLink } from '../../src/firefox/link.ts'
import { issueForDevice } from '../../src/firefox/tokens.ts'
import { grantStore, withGrant } from '../../src/oauth/client.ts'

export function rejectGrant(db: Store, did: string) {
  const grants = grantStore(db)
  return withGrant(did, async () => {
    await grants.get(did)
    await grants.del(did)
  })
}

// Mount the same file handlers in an isolated H3 instance for each in-memory database.
const files = readdirSync(new URL('../../src/routes/', import.meta.url), {
  recursive: true,
  encoding: 'utf8',
})
const routes = await Promise.all(
  files
    .filter((file) => file.endsWith('.ts'))
    .map(async (file) => {
      const [, name, method] = file.match(/^(.*)\.(get|put|post|delete|patch)\.ts$/)!
      const path = ('/' + name).replace(/\/index$/, '') || '/'
      const { default: handler } = await import('../../src/routes/' + file)
      return {
        method: method as 'get' | 'put' | 'post' | 'delete' | 'patch',
        path: path.replace(/\[(\w+)\]/g, ':$1'),
        handler,
      }
    }),
)

export function testApp(
  db: Store,
  origin: string,
  options: Partial<Pick<Service, 'getRemote' | 'oauth' | 'signups'>> = {},
) {
  const service: Service = {
    db,
    origin,
    scope,
    signups: null,
    oauth: {} as Service['oauth'],
    getRemote: remote,
    ...options,
  }
  const app = new H3()
  app.use((event) => {
    event.context.service = service
  })
  app.use(pages)
  // Exercise public navigation middleware without invoking Nuxt's renderer.
  for (const path of ['/', '/setup']) app.on('get', path, () => new Response(null, { status: 204 }))
  for (const route of routes) app.on(route.method, route.path, route.handler)
  return {
    async request(path: string, init?: RequestInit) {
      return app.request(new URL(path, origin).href, init)
    },
  }
}

export async function browserCookie(db: Store, did: string, session = 'fixture') {
  await db.set('browser:' + hash(session), did)
  return `__Host-session=${session}`
}

export function pageHeaders(origin: string, did: string, cookie: string) {
  const browser = hash(cookie.slice('__Host-session='.length))
  return { origin, cookie, 'x-account-binding': pageBinding({ origin, did, browser }) }
}

export function browserPost(
  app: ReturnType<typeof testApp>,
  origin: string,
  did: string,
  cookie: string,
) {
  const headers = pageHeaders(origin, did, cookie)
  return async (path: string, data: object, authorization?: string) =>
    result(
      await app.request(path, {
        method: 'POST',
        headers: authorization ? { ...headers, authorization } : headers,
        body: JSON.stringify(data),
      }),
    )
}

export async function testDevice(db: Store, origin: string, did: string, kid: string) {
  const link = await createLink(db, did, origin, kid, hash('proof'))
  const grant = 'session:' + hash(random())
  await db.set(grant, { did, binding: hash(link.secret) })
  return () => issueForDevice({ db, origin }, link, grant)
}

export async function result(response: Response): Promise<any> {
  if (response.status >= 400) throw new Failure(response.status)
  const body = await response.text()
  return body && response.headers.get('content-type')?.includes('application/json')
    ? JSON.parse(body)
    : body
}
