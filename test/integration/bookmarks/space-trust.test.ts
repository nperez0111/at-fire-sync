import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { createLink } from '../../../src/firefox/link.ts'
import { ProviderFailure, type Call } from '../../../src/space/remote.ts'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'
import { space } from '../../support/space.ts'
import { marker } from '../../support/generation.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const keyId = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://second.example'
const path = '/api/bookmarks/space-trust'

async function fixture(db: Store) {
  const remote = space(did, keyId)
  const cookie = await browserCookie(db, did)
  const headers = { ...pageHeaders(origin, did, cookie), 'content-type': 'application/json' }
  const operations: string[] = []
  let read: Call = remote.call
  const getRemote = async (): Promise<Call> => async (op, args, missing, signal) => {
    operations.push(op)
    return read(op, args, missing, signal)
  }
  const app = testApp(db, origin, { getRemote })
  const post = (body: object = { keyId }, extra: Record<string, string> = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    })
  return {
    remote,
    operations,
    post,
    headers,
    override: (call: Call) => {
      read = call
    },
  }
}

test('unlinked trust is private, stable across publications and scoped to one browser', async () => {
  const db = new Store(':memory:')
  try {
    const { remote, operations, post, headers } = await fixture(db)
    const before = await Array.fromAsync(db.scan('', '~'))
    const response = await post()
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.has('set-cookie'), false)
    const model = await response.json()
    assert.deepEqual(Object.keys(model), ['trustBinding'])
    const { trustBinding } = model
    assert.match(trustBinding, /^[\w-]{43}$/)
    assert.notEqual(trustBinding, marker(did, keyId).value.digest)
    assert.notEqual(trustBinding, headers['x-account-binding'])
    const storage = await remote.load()
    storage.state.modified = 123
    storage.state.collections[':bookmarks'] = {
      modified: 123,
      items: { ':a': { id: 'a', payload: 'opaque', modified: 123 } },
    }
    await storage.commit()
    const after = structuredClone(remote.records)
    assert.deepEqual(await (await post({ keyId, trustBinding })).json(), model)
    const other = pageHeaders(origin, did, await browserCookie(db, did, 'other'))
    const mismatch = await post({ keyId, trustBinding }, other)
    assert.equal(mismatch.status, 409)
    assert.equal(mismatch.headers.get('X-AT-Sync-Error'), 'recovery_key_mismatch')
    assert.notEqual((await (await post({ keyId }, other)).json()).trustBinding, trustBinding)
    assert.deepEqual(remote.records, after)
    assert.deepEqual(remote.reads, [])
    assert.ok(operations.every((op) => op === 'getSpace' || op === 'getRecord'))
    await db.del(keys.browser(hash('other')))
    assert.deepEqual(await Array.fromAsync(db.scan('', '~')), before)
  } finally {
    await db.close()
  }
})

test('Space trust rejects bad requests, linked accounts and reset before contacting the provider', async () => {
  const db = new Store(':memory:')
  try {
    const { post, operations } = await fixture(db)
    const invalidHeaders: Record<string, string>[] = [
      { origin: 'https://other.example' },
      { cookie: '' },
      { 'x-account-binding': hash('other') },
    ]
    for (const extra of invalidHeaders) assert.equal((await post({ keyId }, extra)).status, 403)
    for (const body of [
      {},
      { keyId: 'invalid' },
      { keyId, trustBinding: '' },
      { keyId, proof: hash('unexpected') },
    ])
      assert.equal((await post(body)).status, 400)
    assert.equal((await post({ keyId }, { 'content-type': 'text/plain' })).status, 400)
    assert.equal((await post({ keyId: 'x'.repeat(512) })).status, 413)
    await db.set(keys.resetPending(did), true)
    const pending = await post()
    assert.equal(pending.status, 409)
    assert.equal(pending.headers.get('X-AT-Sync-Error'), 'reset_in_progress')
    await db.del(keys.resetPending(did))
    await createLink(db, did, origin, keyId, hash('proof'))
    assert.equal((await post()).status, 403)
    assert.deepEqual(operations, [])
  } finally {
    await db.close()
  }
})

test('Space trust distinguishes invalidation from inconclusive reads, even during publication', async () => {
  const db = new Store(':memory:')
  try {
    const { post, override, remote } = await fixture(db)
    const { trustBinding } = await (await post()).json()
    const check = async (call: Call, status: number) => {
      override(call)
      const response = await post({ keyId, trustBinding })
      assert.equal(response.status, status)
      if (status === 409)
        assert.match(
          response.headers.get('X-AT-Sync-Error') ?? '',
          /^(missing_generation|reset_in_progress|recovery_key_mismatch)$/,
        )
      assert.ok(!(await response.text()).includes(trustBinding))
    }
    for (const reason of ['authorization', 'unavailable', 'rate'] as const)
      await check(
        async () => {
          throw new ProviderFailure(reason)
        },
        reason === 'authorization' ? 403 : 503,
      )
    await check(async () => null, 403)
    await check(async () => ({ policy: { $type: 'public' } }), 403)
    const generation = marker(did, keyId).value
    for (const replacement of [
      null,
      { value: { ...generation, prefix: 'a'.repeat(64) } },
      { value: { ...generation, digest: hash('new') } },
    ]) {
      for (const changeAt of [1, 2]) {
        let reads = 0
        await check(
          async (op, args) =>
            args.rkey === 'generation' && ++reads === changeAt
              ? replacement
              : remote.call(op, args),
          409,
        )
      }
    }
    for (const key of [
      remote.head,
      remote.head + '-1',
      ...Array.from(remote.records.keys()).filter((k) => k.startsWith('guard-')),
    ])
      await check(async (op, args) => (args.rkey === key ? null : remote.call(op, args)), 503)
    const head = remote.records.get(remote.head)
    for (const patch of [{ format: 99 }, { digest: 'invalid' }, { version: 2 }]) {
      await check(
        async (op, args) =>
          args.rkey === remote.head ? { value: { ...head, ...patch } } : remote.call(op, args),
        503,
      )
    }
    override(remote.call)
    assert.deepEqual(await (await post({ keyId, trustBinding })).json(), { trustBinding })
    assert.equal(remote.stats.writes, 0)
  } finally {
    await db.close()
  }
})

test('logout or a new local fence during the remote read invalidates the response', async () => {
  const db = new Store(':memory:')
  try {
    const { post, override, remote } = await fixture(db)
    for (const [action, status, reason] of [
      [() => db.set(keys.resetPending(did), true), 409, 'reset_in_progress'],
      [() => createLink(db, did, origin, keyId, hash('proof')), 403, null],
      [() => db.del(keys.browser(hash('fixture'))), 403, 'stale_session'],
    ] as const) {
      override(async (op, args) => {
        if (args.rkey === remote.head) await action()
        return remote.call(op, args)
      })
      const response = await post()
      assert.equal(response.status, status)
      assert.equal(response.headers.get('X-AT-Sync-Error'), reason)
      await db.del(keys.link(did))
      await db.del(keys.resetPending(did))
    }
  } finally {
    await db.close()
  }
})
