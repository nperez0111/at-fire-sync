import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { withSyncLock } from '../../../src/account/transaction.ts'
import type { Service } from '../../../src/app/service.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { collection, ref } from '../../../src/space/personal.ts'
import type { Call } from '../../../src/space/remote.ts'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'
import { space } from '../../support/space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://second.example'
const path = '/api/workspace/summary'
const kid = '1700000000000-abcdefghijklmnopqrstuv'

test('only an unlinked, confirmed empty snapshot collection offers setup, without reporting zero totals', async () => {
  const db = new Store(':memory:')
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  const fixture = space(did, kid)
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
  const unavailable = { spaceIssue: 'unavailable' }
  try {
    const before = await Array.fromAsync(db.scan('', '~'))
    assert.deepEqual(await summary(), { spaceIssue: 'uninitialized' })
    assert.deepEqual(await Array.fromAsync(db.scan('', '~')), before)
    for (const page of ['/api/settings', '/api/settings/clients', '/api/settings/account']) {
      const model = await (await app.request(page, { headers })).json()
      assert.equal(model.linked, false)
      assert.deepEqual(model.status, { spaceIssue: 'uninitialized' })
    }
    for (const partial of [
      {},
      { records: [], cursor: 'more' },
      { records: [], cursor: null },
      { records: [{ collection, rkey: fixture.head + '-1' }] },
      { records: [{ collection, rkey: 'passkey-orphan' }] },
    ]) {
      listing = partial
      assert.deepEqual(await summary(), unavailable)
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
      assert.deepEqual(await summary(), unavailable)
      await db.del(key(did))
    }
    await createLink(db, did, origin, kid, hash('proof'))
    assert.deepEqual(await summary(), unavailable)
    assert.ok(operations.every((op) => ['getSpace', 'getRecord', 'listRecords'].includes(op)))
  } finally {
    await db.close()
  }
})

test('summary diagnostics distinguish discovery, guard and cold index failures', async () => {
  const db = new Store(':memory:')
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  const fixture = space(did, kid)
  const items = Object.fromEntries(
    Array.from({ length: 200 }, (_, i) => [
      ':' + i,
      { id: String(i), modified: 1, payload: 'x', expires: 10 },
    ]),
  )
  await fixture.seed({ modified: 1, collections: { ':tabs': { modified: 1, items } } })
  const records = ['generation', ...fixture.records.keys()].map((rkey) => ({
    collection,
    rkey,
    cid: 'fixture',
  }))
  const read: Call = async (op, args) =>
    op === 'listRecords' ? { records } : fixture.call(op, args)
  const verify = async (call: Call, expected: RegExp) => {
    const app = testApp(db, origin, { getRemote: async () => call })
    const response = await app.request(path, { headers })
    assert.match(response.headers.get('server-timing')!, expected)
    assert.deepEqual(await response.json(), { spaceIssue: 'unavailable' })
  }
  try {
    await verify(
      async (op, args) =>
        op === 'listRecords'
          ? {
              records: [...records, { collection, rkey: 'head-' + hash('second'), cid: 'fixture' }],
            }
          : read(op, args),
      /summary_owner_ambiguous_503_3/,
    )
    let cursor = 0
    await verify(
      async (op, args) =>
        op === 'listRecords' ? { records: [], cursor: String(++cursor) } : read(op, args),
      /summary_list_incomplete_503_6/,
    )
    await verify(
      async (op, args) =>
        String(args.rkey).startsWith('chunk-')
          ? { value: { $type: collection, content: 'invalid' } }
          : read(op, args),
      /summary_index_invalid_503_/,
    )
    await verify(
      async (op, args) =>
        String(args.rkey).startsWith('guard-')
          ? { value: { $type: collection, version: 2 } }
          : read(op, args),
      /summary_guard_changed_503_/,
    )
  } finally {
    await db.close()
  }
})

test('summary requires the current browser and page, preserves notices and never renews the session', async () => {
  const db = new Store(':memory:')
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  const browser = hash('fixture')
  let restores = 0
  const app = testApp(db, origin, {
    getRemote: async () => {
      restores++
      return async () => null
    },
  })
  try {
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
    const revoked = testApp(db, origin, {
      getRemote: async () => {
        await db.del(keys.browser(browser))
        return async () => null
      },
    })
    assert.equal((await revoked.request(path, { headers })).status, 403)
  } finally {
    await db.close()
  }
})

test('cold summary uses real GET serialization, opaque pagination and bounded parallel expiry reads beyond six seconds', async () => {
  const db = new Store(':memory:')
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  const fixture = space(did, kid)
  const names = ['history', 'tabs', 'clients', 'bookmarks', 'forms', 'spaces']
  const items = Object.fromEntries(
    Array.from({ length: 200 }, (_, i) => [
      ':' + i,
      { id: String(i), modified: 1, payload: '旧', expires: i < 100 ? 10 : 4_000_000_000 },
    ]),
  )
  await fixture.seed({
    modified: 1,
    collections: Object.fromEntries(names.map((name) => [':' + name, { modified: 1, items }])),
  })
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
  const session = {
    did,
    async fetchHandler(path: string, init: RequestInit) {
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
    },
  }
  const oauth = { restore: async () => session } as unknown as Service['oauth']
  const app = testApp(db, origin, { oauth })
  vi.useFakeTimers()
  try {
    const pending = app.request(path, { headers })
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
  } finally {
    vi.useRealTimers()
    await db.close()
  }
})

test('summary bounds lock wait and total restore time independently and never reads after timeout', async () => {
  const db = new Store(':memory:')
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  const fixture = space(did, kid)
  vi.useFakeTimers()
  try {
    const held = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const lock = withSyncLock(db, did, async () => {
      held.resolve()
      await release.promise
    })
    try {
      await held.promise
      const app = testApp(db, origin, { getRemote: async () => fixture.call })
      const pending = app.request(path, { headers })
      await vi.advanceTimersByTimeAsync(2001)
      const response = await pending
      assert.match(response.headers.get('server-timing')!, /summary_lock_timeout_503_0/)
      assert.deepEqual(await response.json(), { spaceIssue: 'unavailable' })
    } finally {
      release.resolve()
      await lock
    }
    const app = testApp(db, origin, {
      getRemote: async () => {
        await new Promise((resolve) => setTimeout(resolve, 21000))
        return fixture.call
      },
    })
    let finished = false
    const pending = app.request(path, { headers }).then((response) => {
      finished = true
      return response
    })
    await vi.advanceTimersByTimeAsync(19999)
    assert.equal(finished, false)
    await vi.advanceTimersByTimeAsync(1)
    const response = await pending
    assert.match(response.headers.get('server-timing')!, /summary_restore_timeout_503_0/)
    assert.deepEqual(await response.json(), { spaceIssue: 'unavailable' })
    await vi.advanceTimersByTimeAsync(1100)
    assert.equal(fixture.stats.calls, 0)
  } finally {
    vi.useRealTimers()
    await db.close()
  }
})

test('summary failure timing identifies the failing provider stage without echoing private data', async () => {
  const db = new Store(':memory:')
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  const fixture = space(did, kid)
  const session = {
    did,
    async fetchHandler(path: string) {
      const url = new URL(path, origin)
      const op = url.pathname.split('.').at(-1)!
      if (op === 'listRecords')
        return Response.json({ error: 'private-provider-message', message: did }, { status: 400 })
      return Response.json(await fixture.call(op, Object.fromEntries(url.searchParams)))
    },
  }
  const app = testApp(db, origin, {
    oauth: { restore: async () => session } as unknown as Service['oauth'],
  })
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubEnv('NODE_ENV', 'development')
  try {
    const response = await app.request(path, { headers })
    const timing = response.headers.get('server-timing')!
    assert.match(timing, /summary_list_provider_400_3/)
    assert.deepEqual(warning.mock.calls, [['summary_list_provider_400_3']])
    assert.doesNotMatch(timing, /private|did:|https:|fixture/)
    assert.deepEqual(await response.json(), { spaceIssue: 'unavailable' })
  } finally {
    vi.unstubAllEnvs()
    warning.mockRestore()
    await db.close()
  }
})
