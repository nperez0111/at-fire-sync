import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import type { Service } from '../../../src/app/service.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { collection, ref } from '../../../src/space/personal.ts'
import type { Call } from '../../../src/space/remote.ts'
import { pageHeaders, testApp } from '../../support/app.ts'
import { space } from '../../support/space.ts'
import {
  assertReadOnly,
  did,
  fakeClock,
  kid,
  origin,
  settingsPaths,
  signedIn,
  unavailable,
  whileSyncLocked,
} from './fixtures.ts'

const path = '/api/workspace/summary'

async function workspace() {
  const { db, headers: session } = await signedIn()
  const headers = pageHeaders(origin, did, session.cookie)
  const fixture = space(did, kid)
  const summary = (getRemote: Service['getRemote'] = async () => fixture.call) =>
    testApp(db, origin, { getRemote }).request(path, { headers })
  const viaOAuth = (fetchHandler: (path: string, init: RequestInit) => Promise<Response>) => {
    const oauth = { restore: async () => ({ did, fetchHandler }) } as unknown as Service['oauth']
    return testApp(db, origin, { oauth }).request(path, { headers })
  }
  return { db, headers, fixture, summary, viaOAuth }
}

async function seedExpiringItems(
  fixture: ReturnType<typeof space>,
  names: string[],
  payload: string,
  expired: number,
) {
  const items = Object.fromEntries(
    Array.from({ length: 200 }, (_, i) => [
      ':' + i,
      { id: String(i), modified: 1, payload, expires: i < expired ? 10 : 4_000_000_000 },
    ]),
  )
  await fixture.seed({
    modified: 1,
    collections: Object.fromEntries(names.map((name) => [':' + name, { modified: 1, items }])),
  })
}

async function assertUnavailable(response: Response, expected: RegExp) {
  const timing = response.headers.get('server-timing')!
  assert.match(timing, expected)
  assert.deepEqual(await response.json(), unavailable)
  return timing
}

test('only an unlinked, confirmed empty snapshot collection offers setup, without reporting zero totals', async () => {
  const { db, headers, fixture } = await workspace()
  const operations: string[] = []
  let listing: object = { records: [] }
  let marker = false
  let changing = false
  let reads = 0
  const read: Call = async (op, args, missing) => {
    operations.push(op)
    if (op === 'listRecords') return listing
    if (op === 'getRecord' && args.rkey === 'generation') {
      if (missing !== 'RecordNotFound') throw Error('wrong marker lookup')
      if (!marker && (!changing || ++reads === 1)) return null
    }
    return fixture.call(op, args)
  }
  const app = testApp(db, origin, { getRemote: async () => read })
  const summary = async () => await (await app.request(path, { headers })).json()
  const before = await Array.fromAsync(db.scan('', '~'))
  const uninitialized = { spaceIssue: 'uninitialized' }
  assert.deepEqual(await summary(), uninitialized)
  assert.deepEqual(await Array.fromAsync(db.scan('', '~')), before)
  for (const page of settingsPaths) {
    const model = await (await app.request(page, { headers })).json()
    assert.equal(model.linked, false, page)
    assert.deepEqual(model.status, uninitialized, page)
  }
  for (const partial of [
    {},
    { records: [], cursor: 'more' },
    { records: [], cursor: null },
    { records: [{ collection, rkey: fixture.head + '-1' }] },
    { records: [{ collection, rkey: 'passkey-orphan' }] },
  ]) {
    listing = partial
    assert.deepEqual(await summary(), unavailable, JSON.stringify(partial))
  }
  listing = { records: [] }
  changing = true
  assert.deepEqual(await summary(), unavailable)
  changing = false
  marker = true
  assert.deepEqual(await summary(), unavailable)
  listing = {
    records: ['generation', ...fixture.records.keys()].map((rkey) => ({ collection, rkey })),
  }
  fixture.records.delete(fixture.head)
  assert.deepEqual(await summary(), unavailable)
  listing = { records: [] }
  marker = false
  for (const key of [keys.existing, keys.retainedSpace, keys.syncStatus, keys.resetPending]) {
    await db.set(key(did), true)
    assert.deepEqual(await summary(), unavailable, key(did))
    await db.del(key(did))
  }
  await createLink(db, did, origin, kid, hash('proof'))
  assert.deepEqual(await summary(), unavailable)
  assertReadOnly(operations)
})

test('summary diagnostics distinguish discovery, guard and cold index failures', async () => {
  const { fixture, summary } = await workspace()
  await seedExpiringItems(fixture, ['tabs'], 'x', 200)
  const records = ['generation', ...fixture.records.keys()].map((rkey) => ({
    collection,
    rkey,
    cid: 'fixture',
  }))
  const verify = async (
    expected: RegExp,
    list: () => object,
    corrupt?: { prefix: string; value: object },
  ) => {
    const read: Call = async (op, args) => {
      if (op === 'listRecords') return list()
      if (corrupt && String(args.rkey).startsWith(corrupt.prefix)) return { value: corrupt.value }
      return fixture.call(op, args)
    }
    await assertUnavailable(await summary(async () => read), expected)
  }
  const second = { collection, rkey: 'head-' + hash('second'), cid: 'fixture' }
  await verify(/summary_owner_ambiguous_503_3/, () => ({ records: [...records, second] }))
  let cursor = 0
  await verify(/summary_list_incomplete_503_6/, () => ({ records: [], cursor: String(++cursor) }))
  const list = () => ({ records })
  await verify(/summary_index_invalid_503_/, list, {
    prefix: 'chunk-',
    value: { $type: collection, content: 'invalid' },
  })
  await verify(/summary_guard_changed_503_/, list, {
    prefix: 'guard-',
    value: { $type: collection, version: 2 },
  })
})

test('summary requires the current browser and page, preserves notices and never renews the session', async () => {
  const { db, headers, summary } = await workspace()
  const browser = hash('fixture')
  let restores = 0
  const app = testApp(db, origin, {
    getRemote: async () => {
      restores++
      return async () => null
    },
  })
  await db.set(keys.settingsNotice(browser), { name: 'Private device', disconnected: true })
  await db.set(keys.onboarding(browser), { did, session: 'private-session' })
  const before = await Array.fromAsync(db.scan('', '~'))
  for (const invalid of [
    { ...headers, cookie: '' },
    { ...headers, 'x-account-binding': 'wrong' },
    { cookie: headers.cookie },
  ]) {
    assert.equal((await app.request(path, { headers: invalid })).status, 403)
  }
  assert.equal(restores, 0)
  const response = await app.request(path, { headers })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.has('set-cookie'), false)
  assert.match(response.headers.get('server-timing')!, /summary_policy_missing_403_1/)
  assert.deepEqual(await response.json(), { spaceIssue: 'missing' })
  assert.deepEqual(await Array.fromAsync(db.scan('', '~')), before)
  const revoked = await summary(async () => {
    await db.del(keys.browser(browser))
    return async () => null
  })
  assert.equal(revoked.status, 403)
})

test('cold summary uses real GET serialization, opaque pagination and bounded parallel expiry reads beyond six seconds', async () => {
  const { fixture, viaOAuth } = await workspace()
  const names = ['history', 'tabs', 'clients', 'bookmarks', 'forms', 'spaces']
  await seedExpiringItems(fixture, names, '旧', 100)
  const records = [
    'generation',
    ...fixture.records.keys(),
    ...Array.from(
      { length: 300 },
      (_, i) => `chunk-${hash(kid)}-${hash(String(i))}-abcdefghijklmnopqrstuv`,
    ),
  ].sort()
  const requests: URL[] = []
  const cursor = 'opaque+/= &?'
  let active = 0,
    peak = 0
  fakeClock()
  const pending = viaOAuth(async (path, init) => {
    const url = new URL(path, origin)
    requests.push(url)
    const op = url.pathname.split('.').at(-1)!
    const args = Object.fromEntries(url.searchParams)
    assert.equal(init.method ?? 'GET', 'GET')
    assert.equal(args.space, ref(did))
    if (op !== 'getSpace') {
      assert.equal(args.collection, collection)
      assert.equal(args.repo, did)
    }
    const chunk = args.rkey?.startsWith('chunk-')
    if (chunk) peak = Math.max(peak, ++active)
    await new Promise((resolve) => setTimeout(resolve, 2400))
    if (chunk) active--
    if (op === 'listRecords') {
      assert.equal(args.excludeValues, 'true')
      const next = args.cursor === cursor
      const page = next ? records.slice(32) : records.slice(0, 32)
      return Response.json({
        records: page.map((rkey) => ({ rkey, collection, cid: 'fixture' })),
        ...(!next && { cursor }),
      })
    }
    const row = await fixture.call(op, args)
    return row ? Response.json(row) : Response.json({ error: 'RecordNotFound' }, { status: 400 })
  })
  await vi.advanceTimersByTimeAsync(19999)
  const response = await pending
  assert.deepEqual(await response.json(), {
    bytes: 1800,
    collections: Object.fromEntries(
      names.map((name) => [name, { bytes: 300, count: 100, modified: 1 }]),
    ),
  })
  const lists = requests.filter((url) => url.pathname.endsWith('.listRecords'))
  assert.deepEqual(
    lists.map((url) => url.searchParams.get('limit')),
    ['32', '1000'],
  )
  assert.equal(lists[1].searchParams.get('cursor'), cursor)
  assert.ok(peak > 1 && peak <= 6)
  assert.equal(fixture.stats.chunks, 6)
  assert.equal(fixture.stats.writes, 0)
})

test('summary bounds lock wait and total restore time independently and never reads after timeout', async () => {
  const { db, fixture, summary } = await workspace()
  fakeClock()
  await whileSyncLocked(db, async () => {
    const pending = summary()
    await vi.advanceTimersByTimeAsync(2001)
    await assertUnavailable(await pending, /summary_lock_timeout_503_0/)
  })
  let finished = false
  const pending = summary(async () => {
    await new Promise((resolve) => setTimeout(resolve, 21000))
    return fixture.call
  }).then((response) => {
    finished = true
    return response
  })
  await vi.advanceTimersByTimeAsync(19999)
  assert.equal(finished, false)
  await vi.advanceTimersByTimeAsync(1)
  await assertUnavailable(await pending, /summary_restore_timeout_503_0/)
  await vi.advanceTimersByTimeAsync(1100)
  assert.equal(fixture.stats.calls, 0)
})

test('summary failure timing identifies the failing provider stage without echoing private data', async () => {
  const { fixture, viaOAuth } = await workspace()
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubEnv('NODE_ENV', 'development')
  try {
    const response = await viaOAuth(async (path) => {
      const url = new URL(path, origin)
      const op = url.pathname.split('.').at(-1)!
      if (op === 'listRecords')
        return Response.json({ error: 'private-provider-message', message: did }, { status: 400 })
      return Response.json(await fixture.call(op, Object.fromEntries(url.searchParams)))
    })
    const timing = await assertUnavailable(response, /summary_list_provider_400_3/)
    assert.deepEqual(warning.mock.calls, [['summary_list_provider_400_3']])
    assert.doesNotMatch(timing, /private|did:|https:|fixture/)
  } finally {
    vi.unstubAllEnvs()
    warning.mockRestore()
  }
})
