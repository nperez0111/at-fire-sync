// Run via scripts/test-cluster.sh. Both processes mount the real routes, with only
// the external Space replaced by a shared fixture.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { Pool } from 'pg'
import { revokeAccount } from '../../../src/account/revoke.ts'
import { accountTransaction } from '../../../src/account/transaction.ts'
import { random } from '../../../src/core/crypto.ts'
import { hawkAuthorization } from '../../support/hawk.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { now } from '../../../src/core/time.ts'
import { Failure } from '../../../src/core/validation.ts'
import { reserveBatch } from '../../../src/sync/batch.ts'
import { testApp, testDevice } from '../../support/app.ts'
import { initialized, marker } from '../../support/generation.ts'
import { batchRaces } from '../../support/batch-races.ts'

const origin = 'https://storage.example.org'
const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const url = process.env.DATABASE_URL
assert.equal(url, 'postgres://postgres@127.0.0.1:5432/cluster_test')
const db = new Store(url)
assert.equal(db.backend, 'postgres')
let interrupt: ((op: string) => Promise<void>) | undefined
const app = testApp(db, origin, {
  getRemote: async (_, account) => {
    assert.equal(account, did)
    return async (op, args) => {
      await interrupt?.(op)
      if (op === 'getSpace')
        return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
      if (op === 'getRecord') {
        if (args.rkey === 'generation') return marker(did, kid)
        return (await db.get('fixture:' + args.rkey)) ?? null
      }
      assert.equal(op, 'applyWrites')
      const writes = args.writes as { $type: string; rkey: string; value?: object }[]
      await db.transaction(async () => {
        for (const { $type, rkey, value } of writes) {
          const key = 'fixture:' + rkey
          if ($type.endsWith('#create') === !!(await db.get(key))) throw new Failure(503)
          if (value) await db.set(key, { value })
          else await db.del(key)
        }
      })
    }
  },
})

type Request = { path: string; method: string; authorization: string; body?: string }
async function handle(request: Request | 'init' | 'consume' | 'increment' | 'reserve') {
  if (request === 'init') {
    await db.init()
    return { status: 200, body: process.pid }
  }
  if (request === 'consume') return { status: 200, body: (await db.consume('ticket')) ?? null }
  if (request === 'reserve') {
    const owner = keys.batch('quota', '')
    const reserved = await reserveBatch(db, owner + random(), owner, { expires: now() + 60 })
    return { status: 200, body: reserved }
  }
  if (request === 'increment') {
    for (let i = 0; i < 10; i++) {
      await db.locked('counter', async () => {
        await db.set('counter', (await db.get('counter')) + 1)
      })
    }
    return { status: 200, body: null }
  }
  const { path, method, authorization, body } = request
  const response = await app.request(path, { method, headers: { authorization }, body })
  return { status: response.status, body: await response.text() }
}

async function nestedLocks() {
  const events: string[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const refreshes = await db.locked('caller', async () => {
    const first = db.locked('refresh', async () => {
      events.push('first')
      await gate
      await db.set('refreshed', true)
      events.push('saved')
    })
    const second = db.locked('refresh', async () => {
      events.push('second')
      return db.get('refreshed')
    })
    // A different key can enter while the first refresh is suspended.
    await db.locked('other', async () => {
      events.push('other')
      await assert.rejects(
        db.locked('caller', () => assert.fail()),
        /Recursive PostgreSQL/,
      )
    })
    return [first, second]
  })
  // Both the running and queued refresh outlive the caller's lock.
  release()
  const [, saved] = await Promise.all(refreshes)
  assert.deepEqual(events, ['first', 'other', 'saved', 'second'])
  assert.equal(saved, true)
}

async function accountLocks(admin: Pool) {
  const available = async () => {
    const { rows } = await admin.query(
      'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS ok',
      [keys.at(did)],
    )
    return rows[0].ok
  }
  for (const rollback of [false, true]) {
    const attempt = accountTransaction(db, did, async () => {
      assert.equal(await available(), false)
      await db.set('account-write', rollback)
      // The advisory lock must belong to the writer, not another pool session.
      const { rows } = await admin.query(`
        SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND objsubid = 1 AND granted
        INTERSECT
        SELECT pid FROM pg_locks WHERE relation = 'kv'::regclass AND mode = 'RowExclusiveLock'
      `)
      assert.equal(rows.length, 1)
      if (rollback) throw new Error('rollback account')
    })
    if (rollback) await assert.rejects(attempt, /rollback account/)
    else await attempt
    assert.equal(await available(), true)
    assert.equal(await db.get('account-write'), false)
  }
}

async function concurrentResets() {
  const owners = ['did:plc:first', 'did:plc:second']
  for (const owner of owners) {
    await db.set(keys.browser(owner), owner)
    await db.set(keys.session(owner), { did: owner })
  }
  // Both transactions must already own their rows when the scans begin.
  // Locking the other account's browser or grant would deadlock PostgreSQL.
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  let waiting = 0
  await Promise.all(
    owners.map((owner) =>
      accountTransaction(db, owner, async () => {
        assert.equal(await db.get(keys.browser(owner)), owner)
        assert.equal((await db.get(keys.session(owner))).did, owner)
        if (++waiting === owners.length) release()
        await ready
        await revokeAccount(db, owner, 'reset')
      }),
    ),
  )
  for (const owner of owners) {
    assert.equal(await db.get(keys.browser(owner)), undefined)
    assert.equal(await db.get(keys.session(owner)), undefined)
  }
}

async function run() {
  const worker = fork(new URL(import.meta.url))
  // One outstanding request per process; race the two workers, never two IPC replies.
  async function peer(request: Parameters<typeof handle>[0]): ReturnType<typeof handle> {
    const reply = once(worker, 'message', { signal: AbortSignal.timeout(15000) })
    worker.send(request)
    return (await reply)[0]
  }
  try {
    await once(worker, 'message', { signal: AbortSignal.timeout(15000) })
    const [remote] = await Promise.all([peer('init'), db.init()])
    for (const [key, record] of initialized(did, kid)) await db.set('fixture:' + key, record)
    assert.equal(remote.body, worker.pid)
    const replica = new Store(url!)
    try {
      await batchRaces(db, replica)
    } finally {
      await replica.close()
    }
    await nestedLocks()
    await db.set('counter', 0)
    await Promise.all([peer('increment'), handle('increment')])
    assert.equal(await db.get('counter'), 20)
    await db.set('ticket', 'expired', -1)
    assert.equal(await db.claim('ticket', 'live', 60), true)
    const replies = await Promise.all([peer('consume'), handle('consume')])
    assert.deepEqual(replies.map((r) => r.body).sort(), ['live', null])
    assert.equal(await db.get('ticket'), undefined)
    // Exercise the reservation itself without the route's per-account lock.
    for (let i = 0; i < 7; i++) assert.equal((await handle('reserve')).body, true)
    const lastSlot = await Promise.all([peer('reserve'), handle('reserve')])
    assert.deepEqual(lastSlot.map((r) => r.body).sort(), [false, true])

    const issue = await testDevice(db, origin, did, kid)
    const token = await issue()
    function signed(query = '', records?: string[]) {
      const method = records ? 'POST' : 'GET'
      const path = `/1.5/${token.uid}/storage/tabs${query}`
      const authorization = hawkAuthorization(token, method, path)
      const body = records && JSON.stringify(records.map((id) => ({ id, payload: id })))
      return { path, method, authorization, body }
    }

    const first = signed()
    assert.equal((await peer(first)).status, 200)
    assert.equal((await handle(first)).status, 401)
    const race = signed()
    const responses = await Promise.all([peer(race), handle(race)])
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 401])

    const start = await handle(signed('?batch=true', ['a']))
    assert.equal(start.status, 202)
    const query = '?batch=' + JSON.parse(start.body).batch
    // Pause at a real PDS boundary. This isolated cluster has exactly one
    // session advisory lock; kill its backend, not the data connection.
    const admin = new Pool({ connectionString: url })
    async function loseLock(at: string, request: Request, race: () => Promise<void>) {
      let interrupted = false
      let failure: unknown
      interrupt = async (op) => {
        if (op !== at || interrupted) return
        interrupted = true
        try {
          const signal = db.lockSignal()!
          const lost = once(signal, 'abort', { signal: AbortSignal.timeout(5000) })
          const { rows } = await admin.query(
            `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND objsubid = 1 AND granted`,
          )
          assert.equal(rows.length, 1)
          await admin.query('SELECT pg_terminate_backend($1)', [rows[0].pid])
          await lost
          await race()
        } catch (error) {
          failure = error
        }
        if (at === 'applyWrites') throw new Failure(503)
      }
      const response = await handle(request)
      interrupt = undefined
      if (failure) throw failure
      assert.ok(interrupted)
      assert.equal(response.status, 503)
    }
    try {
      await accountLocks(admin)
      await loseLock('getSpace', signed(query, ['stale']), async () => {
        assert.equal((await peer(signed(query, ['b']))).status, 202)
      })
      await loseLock('applyWrites', signed(query + '&commit=true', ['c']), async () => {
        assert.equal((await peer(signed(query, ['late']))).status, 412)
        assert.equal((await peer(signed(query + '&commit=true', ['other']))).status, 412)
      })
    } finally {
      await admin.end()
    }
    assert.deepEqual(JSON.parse((await handle(signed())).body), [])
    assert.equal((await handle(signed(query + '&commit=true', ['c']))).status, 200)
    assert.deepEqual(JSON.parse((await peer(signed())).body).sort(), ['a', 'b', 'c'])
    assert.equal((await peer(signed(query + '&commit=true', []))).status, 400)

    // A revocation is invisible to the peer until commit, and rollback restores
    // both writes even when the transaction spans an asynchronous request.
    const link = keys.link(did)
    await assert.rejects(
      db.transaction(async () => {
        await db.del(link)
        assert.equal(await db.get(link), undefined)
        assert.equal((await peer(signed())).status, 200)
        await db.set('rollback', true)
        throw new Error('abort revocation')
      }),
      /abort revocation/,
    )
    assert.equal(await db.get('rollback'), undefined)
    assert.equal((await handle(signed())).status, 200)
    await db.transaction(async () => {
      await db.del(link)
    })
    assert.equal((await peer(signed())).status, 401)
    await concurrentResets()
    console.log('PostgreSQL cluster: locking, consume, replay, batch and revocation passed')
  } finally {
    worker.kill()
    await db.close()
  }
}

if (process.send) {
  process.on('message', async (request: Parameters<typeof handle>[0]) => {
    process.send!(await handle(request))
  })
  process.send('ready')
} else {
  await run()
}
