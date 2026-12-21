import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { withSyncLock } from '../../../src/account/transaction.ts'
import type { Service } from '../../../src/app/service.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { collection } from '../../../src/space/personal.ts'
import { open } from '../../../src/space/publish.ts'
import { ProviderFailure, type Call } from '../../../src/space/remote.ts'
import { testApp } from '../../support/app.ts'
import { testStore } from '../../support/store.ts'
import {
  assertReadOnly,
  did,
  fakeClock,
  kid,
  origin,
  paginatedSpace,
  settingsPaths,
  signedIn,
  unavailable,
  whileSyncLocked,
} from './fixtures.ts'

async function discovery() {
  const { db, headers } = await signedIn()
  const remote = paginatedSpace()
  // Only undefined falls through: null simulates a missing provider record.
  const page = async (override?: (op: string, args: Record<string, unknown>) => unknown) => {
    const read: Call = async (op, args) => {
      const result = override?.(op, args)
      return result === undefined ? remote.read(op, args) : result
    }
    const app = testApp(db, origin, { getRemote: async () => read })
    const response = await app.request('/api/settings', { headers })
    return (await response.json()).status
  }
  const listing = (records: (cursor: unknown) => object) =>
    page((op, args) => {
      if (op === 'listRecords') return records(args.cursor)
    })
  return { db, remote, page, listing }
}

async function assertDeadline(pending: Promise<Response>, remaining = 6000) {
  await vi.advanceTimersByTimeAsync(remaining)
  const response = await pending
  assert.deepEqual((await response.json()).status, unavailable)
}

test('website sign-in on another installation reads live Space totals without connecting Firefox', async () => {
  const first = testStore()
  const second = testStore()
  const remote = paginatedSpace()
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
  assertReadOnly(remote.operations)
  assert.equal(remote.pages(), 3)
  for (const key of [keys.link, keys.syncStatus, keys.devices, keys.existing])
    assert.equal(await second.get(key(did)), undefined)
})

test('discovery rejects a later owner and incomplete or unordered listings', async () => {
  const { remote, page, listing } = await discovery()
  // Put the second head below the first page in the PDS's descending order.
  for (let i = 0; i < 30; i++) remote.records.set('passkey-' + hash(String(i)), {})
  remote.records.set('head-' + '-'.repeat(43), {})
  assert.deepEqual(await page(), unavailable)
  remote.records.delete('head-' + '-'.repeat(43))
  assert.deepEqual(await page(), { bytes: 0, collections: {} })
  const full = await remote.read('listRecords', { limit: 32, excludeValues: true })
  for (const invalid of [
    { ...full, cursor: '' },
    { ...full, records: [...full.records].reverse(), cursor: 'opaque' },
  ]) {
    assert.deepEqual(await listing(() => invalid), unavailable, `cursor: ${invalid.cursor}`)
  }
  // A provider with an opaque cursor can put another owner after generation.
  const all = await remote.read('listRecords', { limit: 100, excludeValues: true })
  const laterOwner = await listing((cursor) =>
    cursor
      ? { records: [{ collection, rkey: `head-${hash('other')}`, cid: 'fixture' }] }
      : { records: all.records.slice(-32), cursor: 'opaque' },
  )
  assert.deepEqual(laterOwner, unavailable)
  for (let i = 30; i < 3200; i++) remote.records.set('passkey-' + hash(String(i)), {})
  const before = remote.operations.length
  assert.deepEqual(await page(), unavailable)
  assert.equal(remote.pages(before), 4)
})

test('waiting for the Sync lock counts against the deadline and does not issue late reads', async () => {
  const { db, headers } = await signedIn()
  const remote = paginatedSpace()
  const restored = Promise.withResolvers<void>()
  const app = testApp(db, origin, {
    getRemote: async () => {
      restored.resolve()
      return remote.read
    },
  })
  fakeClock()
  await whileSyncLocked(db, async () => {
    const pending = app.request('/api/settings', { headers })
    await restored.promise
    await assertDeadline(pending)
  })
  await withSyncLock(db, did, () => Promise.resolve())
  assert.deepEqual(remote.operations, [])
})

test('a session revoked during restore cannot fetch or render Space metadata', async () => {
  const { db, headers } = await signedIn()
  const remote = paginatedSpace()
  const app = testApp(db, origin, {
    getRemote: async () => {
      await db.del(keys.browser(hash('fixture')))
      return remote.read
    },
  })
  const response = await app.request('/api/settings', { headers })
  assert.deepEqual(await response.json(), { redirect: '/signin?returnTo=/settings' })
  assert.deepEqual(remote.operations, [])
})

async function pendingRestore() {
  const { db, headers } = await signedIn()
  const started = Promise.withResolvers<void>()
  const restored = Promise.withResolvers<Call>()
  const app = testApp(db, origin, {
    getRemote: async () => {
      started.resolve()
      return restored.promise
    },
  })
  fakeClock()
  const pending = app.request('/api/settings', { headers })
  await started.promise
  return { db, pending, restored }
}

test('slow OAuth restore neither blocks Sync nor starts provider reads after the deadline', async () => {
  const remote = paginatedSpace()
  const { db, pending, restored } = await pendingRestore()
  try {
    await withSyncLock(db, did, async () => {
      await db.set(keys.resetPending(did), true)
    })
    await assertDeadline(pending)
    await db.del(keys.resetPending(did))
    restored.resolve(remote.read)
    await vi.advanceTimersByTimeAsync(1)
    assert.deepEqual(remote.operations, [])
  } finally {
    restored.resolve(remote.read)
  }
})

test('the same deadline covers restore and in-flight Space reads and releases the Sync lock', async () => {
  const { db, pending, restored } = await pendingRestore()
  const reading = Promise.withResolvers<AbortSignal>()
  await vi.advanceTimersByTimeAsync(5000)
  restored.resolve(async (_op, _args, _missing, signal) => {
    reading.resolve(signal!)
    return new Promise(() => {})
  })
  const signal = await reading.promise
  assert.equal(signal.aborted, false)
  await assertDeadline(pending, 1000)
  assert.equal(signal.aborted, true)
  await withSyncLock(db, did, () => Promise.resolve())
})

test('Overview and Account report only a sanitized Space issue independently of local activity', async () => {
  const { db, headers } = await signedIn()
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
    for (const path of settingsPaths) {
      const model = await (await app.request(path, { headers })).json()
      assert.equal(model.linked, false, path)
      assert.deepEqual(
        model.status,
        path.endsWith('/account')
          ? { spaceIssue }
          : { spaceIssue, error: 'quota', lastFailure: 123 },
        path,
      )
      assert.ok(!JSON.stringify(model).includes('private-provider-message'), path)
    }
    assert.equal(attempts, settingsPaths.length)
  }
})

test('a concurrent guard rotation retries once without restoring OAuth or writing to the Space', async () => {
  const { db, headers } = await signedIn()
  const remote = paginatedSpace()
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
})

test('unverified metadata never reports an empty snapshot or cached totals', async () => {
  const { db, remote, page, listing } = await discovery()
  await db.set(keys.syncStatus(did), { bytes: 123, collections: {} })
  assert.deepEqual(await page(), { bytes: 0, collections: {} })
  for (const key of ['generation', remote.head, remote.head + '-1']) {
    const status = await page((_, args) => (args.rkey === key ? null : undefined))
    assert.deepEqual(status, unavailable, key)
  }
  for (const opName of ['getSpace', 'listRecords']) {
    const status = await page((op) => (op === opName ? null : undefined))
    assert.deepEqual(
      status,
      opName === 'getSpace' ? { spaceIssue: 'missing' } : unavailable,
      opName,
    )
  }
  const records = [remote.head, `head-${hash('other')}`].map((rkey) => ({ collection, rkey }))
  assert.deepEqual(await listing(() => ({ records })), unavailable)
  const invalidPolicy = await page((op, args) => {
    if (op === 'getSpace') return { space: args.space, policy: {} }
  })
  assert.deepEqual(invalidPolicy, unavailable)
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
    assert.deepEqual(await page(), 'format' in change ? { spaceIssue: 'format' } : unavailable)
  }
  remote.records.set(remote.head, head)
  await db.set(keys.resetPending(did), true)
  assert.deepEqual(await page(), unavailable)
  assert.equal(remote.stats.writes, 0)
  assert.equal(await db.get(keys.link(did)), undefined)
})
