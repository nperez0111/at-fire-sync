import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { withSyncLock } from '../../../src/account/transaction.ts'
import type { Service } from '../../../src/app/service.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { collection, ref } from '../../../src/space/personal.ts'
import { open } from '../../../src/space/publish.ts'
import { ProviderFailure, type Call } from '../../../src/space/remote.ts'
import { browserCookie, testApp } from '../../support/app.ts'
import { space } from '../../support/space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://second.example'
const unavailable = { spaceIssue: 'unavailable' }

function fixture() {
  const remote = space(did, kid)
  const operations: string[] = []
  const call: Call = async (op, args) => {
    operations.push(op)
    if (op === 'listRecords' && args.excludeValues === true) {
      const uri = (key: string) => `${ref(did)}/${did}/${collection}/${key}`
      const names = ['generation', ...remote.records.keys()]
        .sort()
        .reverse()
        .filter((key) => !args.cursor || uri(key) < String(args.cursor))
        .slice(0, Number(args.limit))
      return {
        records: names.map((rkey) => ({ collection, rkey, cid: 'fixture' })),
        cursor: names.length === args.limit ? uri(names.at(-1)!) : undefined,
      }
    }
    return remote.call(op, args)
  }
  return { ...remote, operations, read: call }
}

test('website sign-in on another installation reads live Space totals without connecting Firefox', async () => {
  const first = new Store(':memory:')
  const second = new Store(':memory:')
  const remote = fixture()
  try {
    const link = await createLink(first, did, 'https://first.example', kid, hash('proof'))
    const storage = await open(remote.call, did, kid, link.generation)
    storage.state.modified = 123
    storage.state.collections[':clients'] = {
      modified: 123,
      items: {
        ':a': { id: 'a', payload: 'opaque', modified: 123 },
        ':b': { id: 'b', payload: 'expired', modified: 123, expires: 124 },
      },
    }
    await storage.commit()
    // The reference PDS returns a cursor, with many more chunks beyond it.
    for (let i = 0; i < 5000; i++)
      remote.records.set(`chunk-${hash(kid)}-${hash(String(i))}-abcdefghijklmnopqrstuv`, {})
    const before = structuredClone(remote.records)
    const oauth = { callback: async () => ({ session: { did } }) } as unknown as Service['oauth']
    const app = testApp(second, origin, { oauth, getRemote: async () => remote.read })
    await second.set('state:fixture', { appState: 'flow' })
    await second.set(keys.loginFlow(hash('flow')), { started: Date.now(), target: '/settings' })
    const callback = await app.request('/callback?state=fixture', {
      headers: { cookie: '__Host-flow=flow' },
    })
    assert.equal(callback.headers.get('location'), '/settings')
    const headers = { cookie: callback.headers.get('set-cookie')!.split(';')[0] }
    const page = async (path: string) =>
      (await app.request('/api/settings' + path, { headers })).json()
    const model = await page('')
    const collections = { clients: { count: 1, bytes: 6, modified: 123 } }
    assert.deepEqual(model.status, { collections, bytes: 6 })
    assert.equal(model.linked, false)
    assert.equal(model.welcome, false)
    assert.deepEqual(model.devices, [])
    assert.equal(model.keyId, undefined)
    assert.equal(model.trustBinding, undefined)
    assert.deepEqual((await page('/clients')).status, model.status)
    assert.deepEqual((await page('/account')).status, { collections })
    assert.deepEqual(remote.reads, [])
    assert.deepEqual(remote.records, before)
    assert.ok(
      remote.operations.every((op) => ['getSpace', 'getRecord', 'listRecords'].includes(op)),
    )
    assert.equal(remote.operations.filter((op) => op === 'listRecords').length, 3)
    for (const key of [keys.link, keys.syncStatus, keys.devices, keys.existing])
      assert.equal(await second.get(key(did)), undefined)
  } finally {
    await first.close()
    await second.close()
  }
})

test('discovery rejects a later owner and incomplete or unordered listings', async () => {
  const db = new Store(':memory:')
  const remote = fixture()
  const headers = { cookie: await browserCookie(db, did) }
  try {
    const page = async (read: Call) => {
      const app = testApp(db, origin, { getRemote: async () => read })
      return (await (await app.request('/api/settings', { headers })).json()).status
    }
    // Put the second head below the first page in the PDS's descending order.
    for (let i = 0; i < 30; i++) remote.records.set('passkey-' + hash(String(i)), {})
    remote.records.set('head-' + '-'.repeat(43), {})
    assert.deepEqual(await page(remote.read), unavailable)
    remote.records.delete('head-' + '-'.repeat(43))
    assert.deepEqual(await page(remote.read), { bytes: 0, collections: {} })
    const full = await remote.read('listRecords', { limit: 32, excludeValues: true })
    for (const invalid of [
      { ...full, cursor: '' },
      { ...full, records: [...full.records].reverse(), cursor: 'opaque' },
    ]) {
      assert.deepEqual(
        await page((op, args) =>
          op === 'listRecords' ? Promise.resolve(invalid) : remote.read(op, args),
        ),
        unavailable,
      )
    }
    // A provider with an opaque cursor can put another owner after generation.
    const all = await remote.read('listRecords', { limit: 100, excludeValues: true })
    assert.deepEqual(
      await page(async (op, args) => {
        if (op !== 'listRecords') return remote.read(op, args)
        return args.cursor
          ? { records: [{ collection, rkey: `head-${hash('other')}`, cid: 'fixture' }] }
          : { records: all.records.slice(-32), cursor: 'opaque' }
      }),
      unavailable,
    )
    for (let i = 30; i < 3200; i++) remote.records.set('passkey-' + hash(String(i)), {})
    const before = remote.operations.length
    assert.deepEqual(await page(remote.read), unavailable)
    assert.equal(remote.operations.slice(before).filter((op) => op === 'listRecords').length, 4)
  } finally {
    await db.close()
  }
})

test('waiting for the Sync lock counts against the deadline and does not issue late reads', async () => {
  const db = new Store(':memory:')
  const headers = { cookie: await browserCookie(db, did) }
  const remote = fixture()
  const restored = Promise.withResolvers<void>()
  const app = testApp(db, origin, {
    getRemote: async () => {
      restored.resolve()
      return remote.read
    },
  })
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
      const pending = app.request('/api/settings', { headers })
      await restored.promise
      await vi.advanceTimersByTimeAsync(6000)
      assert.deepEqual((await (await pending).json()).status, unavailable)
    } finally {
      release.resolve()
      await lock
    }
    await withSyncLock(db, did, () => Promise.resolve())
    assert.deepEqual(remote.operations, [])
  } finally {
    vi.useRealTimers()
    await db.close()
  }
})

test('a session revoked during restore cannot fetch or render Space metadata', async () => {
  const db = new Store(':memory:')
  const headers = { cookie: await browserCookie(db, did) }
  const remote = fixture()
  const app = testApp(db, origin, {
    getRemote: async () => {
      await db.del(keys.browser(hash('fixture')))
      return remote.read
    },
  })
  try {
    const response = await app.request('/api/settings', { headers })
    assert.deepEqual(await response.json(), { redirect: '/signin?returnTo=/settings' })
    assert.deepEqual(remote.operations, [])
  } finally {
    await db.close()
  }
})

test('slow OAuth restore neither blocks Sync nor starts provider reads after the deadline', async () => {
  const db = new Store(':memory:')
  const headers = { cookie: await browserCookie(db, did) }
  const remote = fixture()
  const started = Promise.withResolvers<void>()
  const restored = Promise.withResolvers<Call>()
  const app = testApp(db, origin, {
    getRemote: async () => {
      started.resolve()
      return restored.promise
    },
  })
  vi.useFakeTimers()
  try {
    const pending = app.request('/api/settings', { headers })
    await started.promise
    await withSyncLock(db, did, async () => {
      await db.set(keys.resetPending(did), true)
    })
    await vi.advanceTimersByTimeAsync(6000)
    assert.deepEqual((await (await pending).json()).status, unavailable)
    await db.del(keys.resetPending(did))
    restored.resolve(remote.read)
    await vi.advanceTimersByTimeAsync(1)
    assert.deepEqual(remote.operations, [])
  } finally {
    restored.resolve(remote.read)
    vi.useRealTimers()
    await db.close()
  }
})

test('the same deadline covers restore and in-flight Space reads and releases the Sync lock', async () => {
  const db = new Store(':memory:')
  const headers = { cookie: await browserCookie(db, did) }
  const started = Promise.withResolvers<void>()
  const restored = Promise.withResolvers<Call>()
  const reading = Promise.withResolvers<AbortSignal>()
  const app = testApp(db, origin, {
    getRemote: async () => {
      started.resolve()
      return restored.promise
    },
  })
  vi.useFakeTimers()
  try {
    const pending = app.request('/api/settings', { headers })
    await started.promise
    await vi.advanceTimersByTimeAsync(5000)
    restored.resolve(async (_op, _args, _missing, signal) => {
      reading.resolve(signal!)
      return new Promise(() => {})
    })
    const signal = await reading.promise
    assert.equal(signal.aborted, false)
    await vi.advanceTimersByTimeAsync(1000)
    assert.deepEqual((await (await pending).json()).status, unavailable)
    assert.equal(signal.aborted, true)
    await withSyncLock(db, did, () => Promise.resolve())
  } finally {
    vi.useRealTimers()
    await db.close()
  }
})

test('Overview and Account report only a sanitized Space issue independently of local activity', async () => {
  const db = new Store(':memory:')
  const headers = { cookie: await browserCookie(db, did) }
  try {
    await db.set(keys.syncStatus(did), {
      error: 'quota',
      lastFailure: 123,
      bytes: 42,
      collections: {},
    })
    for (const [failure, spaceIssue] of [
      [new ProviderFailure('authorization'), 'authorization'],
      [new ProviderFailure('rate'), 'unavailable'],
      [new Error('private-provider-message: SpaceNotFound'), 'unavailable'],
    ] as const) {
      let attempts = 0
      const app = testApp(db, origin, {
        getRemote: async () => async () => {
          attempts++
          throw failure
        },
      })
      for (const path of ['/api/settings', '/api/settings/clients', '/api/settings/account']) {
        const model = await (await app.request(path, { headers })).json()
        assert.equal(model.linked, false)
        assert.deepEqual(
          model.status,
          path.endsWith('/account')
            ? { spaceIssue }
            : { spaceIssue, error: 'quota', lastFailure: 123 },
        )
        assert.ok(!JSON.stringify(model).includes('private-provider-message'))
      }
      assert.equal(attempts, 3)
    }
  } finally {
    await db.close()
  }
})

test('a concurrent guard rotation retries once without restoring OAuth or writing to the Space', async () => {
  const db = new Store(':memory:')
  const headers = { cookie: await browserCookie(db, did) }
  const remote = fixture()
  try {
    const snapshot = await remote.load()
    snapshot.state.modified = 123
    snapshot.state.collections[':tabs'] = {
      modified: 123,
      items: { ':a': { id: 'a', payload: 'data', modified: 123 } },
    }
    await snapshot.commit()
    const writes = remote.stats.writes
    let restores = 0,
      guards = 0
    const app = testApp(db, origin, {
      getRemote: async () => {
        restores++
        return async (op, args) => {
          if (String(args.rkey).startsWith('guard-') && ++guards !== 2) return null
          return remote.read(op, args)
        }
      },
    })
    const page = async () => (await (await app.request('/api/settings', { headers })).json()).status
    assert.deepEqual(await page(), {
      bytes: 4,
      collections: { tabs: { modified: 123, count: 1, bytes: 4 } },
    })
    assert.equal(restores, 1)
    assert.equal(guards, 2)
    assert.deepEqual(await page(), unavailable)
    assert.equal(restores, 2)
    assert.equal(guards, 4)
    assert.equal(remote.stats.writes, writes)
  } finally {
    await db.close()
  }
})

test('unverified metadata never reports an empty snapshot or cached totals', async () => {
  const db = new Store(':memory:')
  const remote = fixture()
  const headers = { cookie: await browserCookie(db, did) }
  try {
    await db.set(keys.syncStatus(did), { bytes: 123, collections: {} })
    const page = async (read: Call) => {
      const app = testApp(db, origin, { getRemote: async () => read })
      return (await (await app.request('/api/settings', { headers })).json()).status
    }
    assert.deepEqual(await page(remote.read), { bytes: 0, collections: {} })
    for (const key of ['generation', remote.head, remote.head + '-1']) {
      assert.deepEqual(
        await page((op, args) =>
          args.rkey === key ? Promise.resolve(null) : remote.read(op, args),
        ),
        unavailable,
      )
    }
    for (const opName of ['getSpace', 'listRecords']) {
      assert.deepEqual(
        await page((op, args) => (op === opName ? Promise.resolve(null) : remote.read(op, args))),
        opName === 'getSpace' ? { spaceIssue: 'missing' } : unavailable,
      )
    }
    const records = [remote.head, `head-${hash('other')}`].map((rkey) => ({ collection, rkey }))
    assert.deepEqual(
      await page((op, args) =>
        op === 'listRecords' ? Promise.resolve({ records }) : remote.read(op, args),
      ),
      unavailable,
    )
    assert.deepEqual(
      await page((op, args) =>
        op === 'getSpace'
          ? Promise.resolve({ space: args.space, policy: {} })
          : remote.read(op, args),
      ),
      unavailable,
    )
    let generationReads = 0
    assert.deepEqual(
      await page(async (op, args) => {
        const row = await remote.read(op, args)
        if (args.rkey === 'generation' && ++generationReads === 2)
          return { value: { ...row.value, digest: hash('replacement') } }
        return row
      }),
      unavailable,
    )
    const head = remote.records.get(remote.head)
    for (const change of [{ format: 99 }, { digest: 'invalid' }, { version: 2 }]) {
      remote.records.set(remote.head, { ...head, ...change })
      assert.deepEqual(
        await page(remote.read),
        'format' in change ? { spaceIssue: 'format' } : unavailable,
      )
    }
    remote.records.set(remote.head, head)
    await db.set(keys.resetPending(did), true)
    assert.deepEqual(await page(remote.read), unavailable)
    assert.equal(remote.stats.writes, 0)
    assert.equal(await db.get(keys.link(did)), undefined)
  } finally {
    await db.close()
  }
})
