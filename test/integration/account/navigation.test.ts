import { H3 } from 'h3'
import { expect, test, vi } from 'vitest'
import { Store } from '../../../src/core/store.ts'
import { keys } from '../../../src/core/keys.ts'
import { hash } from '../../../src/core/crypto.ts'
import pages from '../../../src/middleware/pages.ts'
import { secureHeaders } from '../../../src/http/security.ts'

test('guide and missing-page navigation expose only a request-local session boolean', async () => {
  const db = new Store(':memory:')
  const restore = vi.fn()
  const service = { db, oauth: { restore } }
  const app = new H3()
  app.use((event) => {
    event.context.service = service
  })
  app.use(pages)
  app.get('/**', async (event) => {
    secureHeaders(event.res.headers)
    const session = event.context.navigationSession as () => Promise<boolean>
    return { signedIn: await session() }
  })
  try {
    const key = keys.browser(hash('fixture'))
    for (const path of ['/', '/privacy', '/setup', '/setup/ios', '/missing']) {
      await db.set(key, 'did:plc:fixture')
      const check = async (sid: string, signedIn: boolean) => {
        const headers = sid ? { cookie: `__Host-session=${sid}` } : undefined
        const response = await app.request(path, { headers })
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(response.headers.has('set-cookie')).toBe(false)
        expect(await response.json()).toEqual({ signedIn })
      }
      await Promise.all([check('fixture', true), check('', false), check('unknown', false)])
      await db.del(key)
      await check('fixture', false)
    }
    expect(restore).not.toHaveBeenCalled()
  } finally {
    await db.close()
  }
})
