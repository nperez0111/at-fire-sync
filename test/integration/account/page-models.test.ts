import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Store } from '../../../src/core/store.ts'
import { browserCookie, testApp, testDevice } from '../../support/app.ts'
import { space } from '../../support/space.ts'
import { keys } from '../../../src/core/keys.ts'
import { hash } from '../../../src/core/crypto.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { testStore } from '../../support/store.ts'
import { did, kid, settingsPaths } from './fixtures.ts'

const origin = 'https://storage.example.org'

const workspacePaths = [
  '/settings/account',
  '/zen',
  '/history',
  '/passwords',
  '/devices',
  '/settings/collections/Custom-1.test',
  '/bookmarks',
  '/settings/recovery',
]

function linkFirefox(db: Store) {
  return createLink(db, did, origin, kid, hash('proof'))
}

async function models(options?: Parameters<typeof testApp>[2], db = testStore()) {
  const app = testApp(db, origin, options)
  const cookie = await browserCookie(db, did)
  const page = async (path: string, session = cookie) =>
    (await app.request('/api' + path, { headers: { cookie: session } })).json()
  return { db, app, cookie, page }
}

async function seedNotices(db: Store, session = 'fixture', name = 'Laptop') {
  const browser = hash(session)
  const change = { name, disconnected: false }
  await db.set(keys.settingsNotice(browser), change)
  await db.set(keys.onboarding(browser), { did, session: 'desktop' })
  await db.set(keys.session('desktop'), { did })
  await db.set(keys.activity(keys.session('desktop')), 123)
  return change
}

async function assertNoticesOnce(
  first: Promise<Response>,
  revisit: () => Promise<Response>,
  change: object,
) {
  const current = await (await first).json()
  assert.equal(current.welcome, true)
  assert.deepEqual(current.change, change)
  const next = await (await revisit()).json()
  assert.equal(next.welcome, false)
  assert.equal(next.change, undefined)
}

test('only account page models renew the browser; all models are private JSON', async () => {
  const db = testStore()
  const { call } = space(did, kid)
  const app = testApp(db, origin, { getRemote: async () => call })
  await testDevice(db, origin, did, kid)
  const headers = { cookie: await browserCookie(db, did), 'accept-encoding': 'gzip, br' }
  for (const path of [
    '/signin',
    '/connect',
    '/pair',
    '/settings',
    '/settings/clients',
    ...workspacePaths,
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
})

test('workspace pages share a browser identity and preserve Overview notices', async () => {
  const { db, app, page } = await models()
  const name = 'alice.example.org'
  await db.set(keys.display(did), name)
  const change = { name: 'Work', disconnected: false }
  await db.set(keys.settingsNotice(hash('fixture')), change)
  assert.deepEqual(await page('/signin'), { target: '/settings' })
  assert.deepEqual(await page('/signin?service=sync'), { target: '/connect' })
  assert.equal((await page('/bookmarks')).trustBinding, undefined)
  const link = await linkFirefox(db)
  const { binding, trustBinding } = await page('/bookmarks')
  assert.ok(binding && trustBinding && binding !== trustBinding)
  for (const path of [
    ...workspacePaths,
    '/settings/collections/bookmarks',
    '/settings/collections/spaces',
    '/settings/collections/passwords',
    '/settings/collections/history',
    '/settings/collections/clients',
  ]) {
    const redirect = await app.request(path + '?state=private')
    assert.equal(redirect.headers.get('location'), '/signin?returnTo=' + path)
    assert.equal((await page('/signin?returnTo=' + path)).target, path)
    const model = await page(path)
    assert.equal(model.change, undefined, path)
    assert.equal(model.did, did, path)
    assert.equal(model.name, name, path)
    assert.equal(model.binding, binding, path)
    assert.equal(model.keyId, kid, path)
    assert.equal(model.trustBinding, trustBinding, path)
    assert.ok(!JSON.stringify(model).includes(link.secret), path)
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
})

test('linked settings pages can render local data before the bound Space read', async () => {
  const remote = space(did, kid)
  let reads = 0
  const { db, cookie, app } = await models({
    getRemote: async () => {
      reads++
      return remote.call
    },
  })
  await linkFirefox(db)
  await db.set(keys.syncStatus(did), { lastSuccess: 123, collections: {}, bytes: 42 })
  await remote.seed({ modified: 123, collections: {} })
  const headers = { cookie, 'x-defer-summary': '1' }
  for (const path of settingsPaths) {
    const model = await (await app.request(path, { headers })).json()
    assert.deepEqual(model.status, {
      summaryDeferred: true,
      ...(path.endsWith('/account') ? {} : { lastSuccess: 123 }),
    })
  }
  assert.equal(reads, 0)
  const { binding } = await (await app.request('/api/bookmarks', { headers })).json()
  const response = await app.request('/api/workspace/summary', {
    headers: { cookie, 'x-account-binding': binding },
  })
  assert.deepEqual((await response.json()).collections, {})
  assert.ok(reads > 0)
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
  try {
    const { page } = await models({ getRemote: async () => remote.call }, db)
    await linkFirefox(db)
    await remote.seed({
      modified: 123,
      collections: {
        ':history': { modified: 123, items: { ':a': { id: 'a', payload: 'data', modified: 123 } } },
      },
    })
    const collections = { history: { count: 1, bytes: 4, modified: 123 } }
    const status = { collections, bytes: 4, lastSuccess: 123 }
    await db.set(keys.syncStatus(did), { lastSuccess: 123, bytes: 42, collections: {} })
    const change = await seedNotices(db)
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
    const db = testStore()
    const remote = space(did, kid)
    const app = testApp(db, origin, { getRemote: async () => remote.call })
    const workspace = async (cookie: string) =>
      (await app.request('/api/bookmarks', { headers: { cookie } })).json()
    const prior = await workspace(await browserCookie(db, previous, 'prior'))
    const cookie = await browserCookie(db, did, 'fresh')
    await linkFirefox(db)
    const fresh = await workspace(cookie)
    const change = await seedNotices(db, 'fresh', 'New laptop')

    const settings = (binding: string, path = '/api/settings') =>
      app.request(path, { headers: { cookie, 'x-account-binding': binding } })
    for (const path of settingsPaths) {
      const rejected = await settings(prior.binding, path)
      assert.equal(rejected.status, 403, path)
      assert.equal(rejected.headers.get('cache-control'), 'no-store', path)
    }
    assert.equal((await settings('')).status, 403)
    await assertNoticesOnce(
      settings(fresh.binding),
      () => app.request('/api/settings', { headers: { cookie } }),
      change,
    )
  },
)

test('canceling Overview during a Space read leaves both notices for the next visit', async () => {
  const controller = new AbortController()
  const remote = space(did, kid)
  const { db, app, cookie, page } = await models({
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
  await linkFirefox(db)
  const { binding } = await page('/bookmarks')
  const headers = { cookie, 'x-account-binding': binding }
  const change = await seedNotices(db)

  await app.request('/api/settings', { headers, signal: controller.signal })
  assert.equal(controller.signal.aborted, true)
  const overview = () => app.request('/api/settings', { headers })
  await assertNoticesOnce(overview(), overview, change)
})

test('a stale workspace cannot sign out a replacement browser session', async () => {
  const { db, app, page } = await models()
  const stale = await page('/settings')
  const cookie = await browserCookie(db, 'did:plc:replacement', 'replacement')
  const settings = () => page('/settings', cookie)
  const current = await settings()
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
    assert.equal((await settings()).binding, current.binding)
  }
  assert.equal((await logout(`binding=${current.binding}`)).status, 303)
  assert.equal((await settings()).redirect, '/signin?returnTo=/settings')
})

test('cached previews require the current local link state without opening the Space or renewing the session', async () => {
  let remoteCalls = 0
  const { db, app, cookie, page } = await models({
    getRemote: async () => {
      remoteCalls++
      throw Error('Unexpected Space lookup')
    },
  })
  const { binding } = await page('/bookmarks')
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

  await linkFirefox(db)
  const linked = { 'x-trust-binding': (await page('/bookmarks')).trustBinding }
  assert.equal(await preview(), 403)
  assert.equal(await preview(linked), 204)
  assert.equal(await preview({ ...linked, 'x-account-binding': 'wrong' }, true), 403)
  await db.set(keys.resetPending(did), true)
  assert.equal(await preview(linked), 403)
  await db.del(keys.resetPending(did))
  await linkFirefox(db)
  assert.equal(await preview(linked), 403)
  await db.del(keys.link(did))
  assert.equal(await preview(linked), 403)
  assert.equal(await preview(), 204)
  await db.del(keys.browser(hash('fixture')))
  assert.equal(await preview({}, true), 403)
  assert.equal(remoteCalls, 0)
})

test('trusted unlock requires the same live browser and link, without renewing either', async () => {
  const { db, app, cookie, page } = await models()
  const link = await linkFirefox(db)
  const { binding, trustBinding } = await page('/settings')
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
  const other = await page('/settings', await browserCookie(db, did, 'other'))
  assert.equal(await probe(other.trustBinding), 403)
  await db.set(keys.resetPending(did), true)
  assert.equal((await page('/settings')).trustBinding, undefined)
  assert.equal(await probe(trustBinding), 403)
  assert.equal(await probe(), 204)
  await db.del(keys.resetPending(did))
  for (const [field, value] of Object.entries({
    origin: 'https://other.example',
    did: 'did:plc:other',
    secret: '',
    generation: '',
    proof: '',
  })) {
    await db.set(keys.link(did), { ...link, [field]: value })
    assert.equal((await page('/settings')).trustBinding, undefined, field)
    assert.equal(await probe(trustBinding), 403, field)
  }
  await linkFirefox(db)
  const fresh = await page('/settings')
  assert.equal(fresh.binding, binding)
  assert.notEqual(fresh.trustBinding, trustBinding)
  assert.equal(await probe(trustBinding), 403)
  assert.equal(await probe(fresh.trustBinding), 204)
  await app.request('/settings/logout', { method: 'POST', headers: { origin, cookie } })
  assert.equal(await probe(fresh.trustBinding), 403)
  assert.equal(await probe(), 403)
})
