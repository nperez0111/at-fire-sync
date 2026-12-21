import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Store } from '../../../src/core/store.ts'
import { browserCookie, testApp, testDevice } from '../../support/app.ts'
import { space } from '../../support/space.ts'
import { keys } from '../../../src/core/keys.ts'
import { hash } from '../../../src/core/crypto.ts'
import { createLink } from '../../../src/firefox/link.ts'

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
      '/settings/account',
      '/settings/collections/Custom-1.test',
      '/zen',
      '/history',
      '/passwords',
      '/devices',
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

test('workspace pages share a browser identity and preserve Overview notices', async () => {
  const db = new Store(':memory:')
  const app = testApp(db, origin)
  try {
    const cookie = await browserCookie(db, did)
    const name = 'alice.example.org'
    await db.set(keys.display(did), name)
    const change = { name: 'Work', disconnected: false }
    await db.set(keys.settingsNotice(hash('fixture')), change)
    const page = async (path: string) =>
      (await app.request('/api' + path, { headers: { cookie } })).json()
    assert.deepEqual(await page('/signin'), { target: '/settings' })
    assert.deepEqual(await page('/signin?service=sync'), { target: '/connect' })
    assert.equal((await page('/bookmarks')).trustBinding, undefined)
    const link = await createLink(db, did, origin, kid, hash('proof'))
    const { binding, trustBinding } = await page('/bookmarks')
    assert.ok(binding && trustBinding && binding !== trustBinding)
    for (const path of [
      '/settings/account',
      '/zen',
      '/history',
      '/passwords',
      '/devices',
      '/settings/collections/bookmarks',
      '/settings/collections/spaces',
      '/settings/collections/passwords',
      '/settings/collections/history',
      '/settings/collections/clients',
      '/settings/collections/Custom-1.test',
      '/bookmarks',
      '/settings/recovery',
    ]) {
      const redirect = await app.request(path + '?state=private')
      assert.equal(redirect.headers.get('location'), '/signin?returnTo=' + path)
      assert.equal((await page('/signin?returnTo=' + path)).target, path)
      const model = await page(path)
      assert.equal(model.change, undefined)
      assert.equal(model.did, did)
      assert.equal(model.name, name)
      assert.equal(model.binding, binding)
      assert.equal(model.keyId, kid)
      assert.equal(model.trustBinding, trustBinding)
      assert.ok(!JSON.stringify(model).includes(link.secret))
    }
    const overview = await page('/settings')
    assert.deepEqual(overview.change, change)
    assert.equal(overview.trustBinding, trustBinding)
    assert.equal((await page('/settings/clients')).trustBinding, trustBinding)
    assert.equal((await page('/settings')).change, undefined)
    for (const invalid of ['__proto__', 'x'.repeat(33), 'bad%2Fname', 'bad%20name']) {
      const path = '/settings/collections/' + invalid
      assert.equal((await app.request(path)).status, 404)
      assert.equal((await app.request('/api' + path)).status, 404)
      assert.notEqual((await page('/signin?returnTo=' + path)).target, path)
    }
  } finally {
    await db.close()
  }
})

test('Account needs no device registry and leaves device and welcome notices for their pages', async () => {
  class FixtureStore extends Store {
    devicesAvailable = false
    override get(key: string) {
      if (!this.devicesAvailable && key === keys.devices(did))
        throw new Error('Devices unavailable')
      return super.get(key)
    }
  }
  const db = new FixtureStore(':memory:')
  const remote = space(did, kid)
  const app = testApp(db, origin, { getRemote: async () => remote.call })
  try {
    const headers = { cookie: await browserCookie(db, did) }
    const page = async (path: string) => (await app.request('/api' + path, { headers })).json()
    await createLink(db, did, origin, kid, hash('proof'))
    const browser = hash('fixture')
    const change = { name: 'Laptop', disconnected: false }
    await remote.seed({
      modified: 123,
      collections: {
        ':history': { modified: 123, items: { ':a': { id: 'a', payload: 'data', modified: 123 } } },
      },
    })
    const collections = { history: { count: 1, bytes: 4, modified: 123 } }
    const status = { collections, bytes: 4, lastSuccess: 123 }
    await db.set(keys.syncStatus(did), { lastSuccess: 123, bytes: 42, collections: {} })
    await db.set(keys.settingsNotice(browser), change)
    await db.set(keys.onboarding(browser), { did, session: 'desktop' })
    await db.set(keys.session('desktop'), { did })
    await db.set(keys.activity(keys.session('desktop')), 123)
    assert.deepEqual(await page('/settings/account'), {
      ...(await page('/bookmarks')),
      linked: true,
      status: { collections },
    })

    db.devicesAvailable = true
    await db.set(keys.devices(did), { laptop: { name: 'Laptop' } })
    const clients = await page('/settings/clients')
    assert.deepEqual(clients.devices, [{ id: 'laptop', name: 'Laptop' }])
    assert.deepEqual(clients.change, change)
    assert.equal(clients.welcome, false)
    const overview = await page('/settings')
    assert.deepEqual(overview.devices, clients.devices)
    assert.deepEqual(overview.status, status)
    assert.equal(overview.change, undefined)
    assert.equal(overview.welcome, true)
    assert.equal((await page('/settings')).welcome, false)
  } finally {
    await db.close()
  }
})

test.each([did, 'did:plc:other'])(
  'stale settings navigation from %s leaves both notices for the current browser session',
  async (previous) => {
    const db = new Store(':memory:')
    const remote = space(did, kid)
    const app = testApp(db, origin, { getRemote: async () => remote.call })
    try {
      const workspace = async (cookie: string) =>
        (await app.request('/api/bookmarks', { headers: { cookie } })).json()
      const prior = await workspace(await browserCookie(db, previous, 'prior'))
      const cookie = await browserCookie(db, did, 'fresh')
      await createLink(db, did, origin, kid, hash('proof'))
      const fresh = await workspace(cookie)
      const browser = hash('fresh')
      const change = { name: 'New laptop', disconnected: false }
      await db.set(keys.settingsNotice(browser), change)
      await db.set(keys.onboarding(browser), { did, session: 'desktop' })
      await db.set(keys.session('desktop'), { did })
      await db.set(keys.activity(keys.session('desktop')), 123)

      const settings = (binding: string, path = '/api/settings') =>
        app.request(path, { headers: { cookie, 'x-account-binding': binding } })
      for (const path of ['/api/settings', '/api/settings/clients', '/api/settings/account']) {
        const rejected = await settings(prior.binding, path)
        assert.equal(rejected.status, 403)
        assert.equal(rejected.headers.get('cache-control'), 'no-store')
      }
      assert.equal((await settings('')).status, 403)
      const current = await (await settings(fresh.binding)).json()
      assert.equal(current.welcome, true)
      assert.deepEqual(current.change, change)
      const next = await (await app.request('/api/settings', { headers: { cookie } })).json()
      assert.equal(next.welcome, false)
      assert.equal(next.change, undefined)
    } finally {
      await db.close()
    }
  },
)

test('canceling Overview during a Space read leaves both notices for the next visit', async () => {
  const db = new Store(':memory:')
  const controller = new AbortController()
  const remote = space(did, kid)
  const app = testApp(db, origin, {
    getRemote:
      async () =>
      async (...args) => {
        if (!controller.signal.aborted) {
          controller.abort()
          throw Error('Interrupted Space read')
        }
        return remote.call(...args)
      },
  })
  try {
    const cookie = await browserCookie(db, did)
    await createLink(db, did, origin, kid, hash('proof'))
    const { binding } = await (await app.request('/api/bookmarks', { headers: { cookie } })).json()
    const headers = { cookie, 'x-account-binding': binding }
    const browser = hash('fixture')
    const change = { name: 'Laptop', disconnected: false }
    await db.set(keys.settingsNotice(browser), change)
    await db.set(keys.onboarding(browser), { did, session: 'desktop' })
    await db.set(keys.session('desktop'), { did })
    await db.set(keys.activity(keys.session('desktop')), 123)

    await app.request('/api/settings', { headers, signal: controller.signal })
    assert.equal(controller.signal.aborted, true)
    const overview = async () => (await app.request('/api/settings', { headers })).json()
    const current = await overview()
    assert.equal(current.welcome, true)
    assert.deepEqual(current.change, change)
    const next = await overview()
    assert.equal(next.welcome, false)
    assert.equal(next.change, undefined)
  } finally {
    await db.close()
  }
})

test('a stale workspace cannot sign out a replacement browser session', async () => {
  const db = new Store(':memory:')
  const app = testApp(db, origin)
  try {
    const page = async (cookie: string) =>
      (await app.request('/api/settings', { headers: { cookie } })).json()
    const stale = await page(await browserCookie(db, did))
    const cookie = await browserCookie(db, 'did:plc:replacement', 'replacement')
    const current = await page(cookie)
    const logout = (body: string) =>
      app.request('/settings/logout', { method: 'POST', headers: { origin, cookie }, body })
    for (const body of [
      `binding=${stale.binding}`,
      'binding=',
      `binding=${current.binding}&binding=${stale.binding}`,
    ]) {
      const response = await logout(body)
      assert.equal(response.status, 403)
      assert.equal(response.headers.has('set-cookie'), false)
      assert.equal((await page(cookie)).binding, current.binding)
    }
    assert.equal((await logout(`binding=${current.binding}`)).status, 303)
    assert.equal((await page(cookie)).redirect, '/signin?returnTo=/settings')
  } finally {
    await db.close()
  }
})

test('cached previews require the current local link state without opening the Space or renewing the session', async () => {
  const db = new Store(':memory:')
  let remoteCalls = 0
  const app = testApp(db, origin, {
    getRemote: async () => {
      remoteCalls++
      throw Error('Unexpected Space lookup')
    },
  })
  try {
    const cookie = await browserCookie(db, did)
    const page = async () => (await app.request('/api/bookmarks', { headers: { cookie } })).json()
    const { binding } = await page()
    const preview = async (extra: Record<string, string> = {}, stale = false) => {
      const response = await app.request('/api/bookmarks/session', {
        headers: { cookie, 'x-account-binding': binding, 'x-library-preview': '1', ...extra },
      })
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.equal(response.headers.has('set-cookie'), false)
      assert.equal(response.headers.get('X-AT-Sync-Error') === 'stale_session', stale)
      return response.status
    }

    assert.equal(await preview(), 204)
    assert.equal(await preview({ 'x-library-preview': '1, 1' }), 400)
    assert.equal(await preview({ 'x-trust-binding': '' }), 403)
    assert.equal(await preview({ 'x-account-binding': 'wrong' }, true), 403)
    await db.set(keys.resetPending(did), true)
    assert.equal(await preview(), 403)
    await db.del(keys.resetPending(did))

    await createLink(db, did, origin, kid, hash('proof'))
    const linked = { 'x-trust-binding': (await page()).trustBinding }
    assert.equal(await preview(), 403)
    assert.equal(await preview(linked), 204)
    assert.equal(await preview({ ...linked, 'x-account-binding': 'wrong' }, true), 403)
    await db.set(keys.resetPending(did), true)
    assert.equal(await preview(linked), 403)
    await db.del(keys.resetPending(did))
    await createLink(db, did, origin, kid, hash('proof'))
    assert.equal(await preview(linked), 403)
    await db.del(keys.link(did))
    assert.equal(await preview(linked), 403)
    assert.equal(await preview(), 204)
    await db.del(keys.browser(hash('fixture')))
    assert.equal(await preview({}, true), 403)
    assert.equal(remoteCalls, 0)
  } finally {
    await db.close()
  }
})

test('trusted unlock requires the same live browser and link, without renewing either', async () => {
  const db = new Store(':memory:')
  const app = testApp(db, origin)
  try {
    const cookie = await browserCookie(db, did)
    const link = await createLink(db, did, origin, kid, hash('proof'))
    const page = async (session = cookie) =>
      (await app.request('/api/settings', { headers: { cookie: session } })).json()
    const { binding, trustBinding } = await page()
    const probe = async (trust?: string) => {
      const response = await app.request('/api/bookmarks/session', {
        headers: {
          cookie,
          'x-account-binding': binding,
          ...(trust !== undefined && { 'x-trust-binding': trust }),
        },
      })
      assert.equal(response.headers.has('set-cookie'), false)
      return response.status
    }
    assert.equal(await probe(trustBinding), 204)
    assert.equal(await probe(''), 403)
    assert.equal(await probe((await page(await browserCookie(db, did, 'other'))).trustBinding), 403)
    await db.set(keys.resetPending(did), true)
    assert.equal((await page()).trustBinding, undefined)
    assert.equal(await probe(trustBinding), 403)
    assert.equal(await probe(), 204)
    await db.del(keys.resetPending(did))
    for (const replacement of [
      { ...link, origin: 'https://other.example' },
      { ...link, did: 'did:plc:other' },
      { ...link, secret: '' },
      { ...link, generation: '' },
      { ...link, proof: '' },
    ]) {
      await db.set(keys.link(did), replacement)
      assert.equal((await page()).trustBinding, undefined)
      assert.equal(await probe(trustBinding), 403)
    }
    await createLink(db, did, origin, kid, hash('proof'))
    const fresh = await page()
    assert.equal(fresh.binding, binding)
    assert.notEqual(fresh.trustBinding, trustBinding)
    assert.equal(await probe(trustBinding), 403)
    assert.equal(await probe(fresh.trustBinding), 204)
    await app.request('/settings/logout', { method: 'POST', headers: { origin, cookie } })
    assert.equal(await probe(fresh.trustBinding), 403)
    assert.equal(await probe(), 403)
  } finally {
    await db.close()
  }
})
