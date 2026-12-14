import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Failure, hash, Store } from '../src/core/shared.ts'
import { createLink } from '../src/firefox/link.ts'
import { verifyGeneration } from '../src/storage/recovery.ts'
import type { Call } from '../src/storage/remote.ts'
import { open } from '../src/storage/spaces.ts'
import { browserCookie, result, testApp } from './app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const other = '1700000000001-abcdefghijklmnopqrstuv'
const proof = hash('browser proof')

function provider(exists = false) {
  const records = new Map<string, { value: any }>()
  const call: Call = async (op, args: any) => {
    if (op === 'createSpace') {
      assert.equal(exists, false)
      exists = true
      return {}
    }
    if (op === 'getSpace')
      return exists
        ? { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
        : null
    assert.equal(args.repo, did)
    if (op === 'getRecord') return records.get(args.rkey) ?? null
    if (op === 'listRecords')
      return { records: [...records.keys()].slice(0, args.limit).map((rkey) => ({ rkey })) }
    assert.equal(op, 'applyWrites')
    for (const w of args.writes)
      if (w.$type.endsWith('#create') && records.has(w.rkey)) throw new Failure(503)
    for (const w of args.writes)
      if (w.value) records.set(w.rkey, { value: w.value })
      else records.delete(w.rkey)
  }
  return { records, call }
}

function instance(call: Call, origin = 'https://new.example') {
  const db = new Store(':memory:')
  const cookie = browserCookie(db, did)
  const app = testApp(db, origin, {
    getRemote: async (_, account) => {
      assert.equal(account, did)
      return call
    },
  })
  const post = async (path: string, data: object) =>
    result(
      await app.request(path, {
        method: 'POST',
        headers: { origin, cookie },
        body: JSON.stringify(data),
      }),
    )
  async function login(key = kid, binding = proof) {
    const { transaction } = await post('/begin', {})
    return post('/finish', {
      transaction,
      kid: key,
      proof: binding,
      challenge: hash('challenge'),
      jwe: 'encrypted',
    })
  }
  return { db, origin, login, link: () => db.get('link:' + did) }
}

test('a fresh instance recovers the same generation but issues independent credentials', async () => {
  const { call, records } = provider()
  const first = instance(call, 'https://first.example')
  const second = instance(call)
  await first.login()
  const marker = JSON.stringify([...records.values()])
  for (const secret of [proof, first.link().secret, kid]) assert.ok(!marker.includes(secret))
  await assert.rejects(second.login(other), { status: 409 })
  await assert.rejects(second.login(kid, hash('wrong')), { status: 409 })
  assert.equal(second.link(), undefined)
  assert.equal(JSON.stringify([...records.values()]), marker)
  const snapshot = await open(call, did, first.link().kid)
  snapshot.state.modified = 123
  await snapshot.commit()
  assert.ok((await second.login()).code)
  assert.notEqual(first.link().secret, second.link().secret)
  assert.equal(second.link().origin, second.origin)
  assert.equal((await open(call, did, second.link().kid)).state.modified, 123)
})

test('a missing committed head never appears empty, even with a valid marker', async () => {
  const { call, records } = provider()
  await instance(call).login()
  await (await open(call, did, kid)).commit()
  records.delete('head-' + hash(kid))
  await assert.rejects(open(call, did, kid), { status: 503 })
  await assert.rejects(instance(call).login(), { status: 503 })
})

test('only an existing verified link may recover orphan-only legacy uploads', async () => {
  const { call, records } = provider(true)
  records.set('a'.repeat(64) + '-0', { value: { content: 'YQ==' } })
  await assert.rejects(instance(call).login(), { status: 409 })
  const old = instance(call)
  createLink(old.db, did, old.origin, kid, proof)
  await old.login()
  assert.ok(records.has('generation'))
})

test('legacy snapshot requires the matching fingerprint before migration', async () => {
  const { call, records } = provider(true)
  const snapshot = await open(call, did, kid)
  await snapshot.commit()
  const before = new Map(records)
  const fresh = instance(call)
  await assert.rejects(fresh.login(other), { status: 409 })
  assert.deepEqual(records, before)
  await fresh.login()
  assert.equal(records.size, before.size + 1)
  await assert.rejects(instance(call).login(kid, hash('wrong')), { status: 409 })
})

test('legacy local credentials survive migration and lost write acknowledgement', async () => {
  const { call } = provider(true)
  const local = instance(async (op, data, missing) => {
    const response = await call(op, data, missing)
    if (op === 'applyWrites') throw new Failure(503)
    return response
  })
  const old = createLink(local.db, did, local.origin, kid, proof)
  await assert.rejects(local.login(other), { status: 409 })
  await local.login()
  assert.deepEqual(local.link(), old)
  await instance(call).login()
})

test('an unconfirmed generation write leaves no local link and can be retried', async () => {
  const { call } = provider()
  let outage = true
  const fresh = instance(async (op, data, missing) => {
    if (outage && op === 'applyWrites') throw new Failure(503)
    return call(op, data, missing)
  })
  await assert.rejects(fresh.login(), { status: 503 })
  assert.equal(fresh.link(), undefined)
  outage = false
  await fresh.login()
  assert.equal(fresh.link().kid, kid)
})

test('concurrent initializations cannot claim two generations', async () => {
  const { call } = provider(true)
  const outcomes = await Promise.allSettled(
    [kid, other].map((key) => verifyGeneration(call, did, key, proof)),
  )
  assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1)
  const failure = outcomes.find((r) => r.status === 'rejected')
  assert.equal(failure?.reason.status, 409)
})
