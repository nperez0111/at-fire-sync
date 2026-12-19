import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Store } from '../../../src/core/store.ts'
import { browserCookie, testApp, testDevice } from '../../support/app.ts'
import { space } from '../../support/space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://storage.example.org'

test('only account page models renew the browser; all models are private JSON', async () => {
  const db = new Store(':memory:')
  const { call } = space(did, kid)
  const app = testApp(db, origin, { getRemote: async () => call })
  try {
    await testDevice(db, origin, did, kid)
    const headers = { cookie: await browserCookie(db, did), 'accept-encoding': 'gzip, br' }
    for (const path of [
      '/signin',
      '/connect',
      '/pair',
      '/settings',
      '/settings/clients',
      '/settings/recovery',
      '/bookmarks',
      '/reset',
      '/settings/delete',
    ]) {
      const response = await app.request('/api' + path + '?state=private-state', { headers })
      assert.equal(response.status, 200, path)
      assert.equal(response.headers.has('set-cookie'), path !== '/signin', path)
      assert.match(response.headers.get('content-type')!, /^application\/json/, path)
      assert.equal(response.headers.get('cache-control'), 'no-store', path)
      assert.equal(response.headers.get('content-encoding'), null, path)
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path)
      assert.equal(response.headers.get('x-frame-options'), 'DENY', path)
      assert.doesNotMatch(
        response.headers.get('content-security-policy')!,
        /public.api.bsky.app/,
        path,
      )
      assert.doesNotMatch(await response.text(), /private-state|private-secret/, path)
    }
  } finally {
    await db.close()
  }
})
