import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Failure } from '../src/core/validation.ts'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { verifyGeneration } from '../src/space/generation.ts'
import type { Call } from '../src/space/remote.ts'
import { open } from '../src/space/publish.ts'
import { browserCookie, pageHeaders, result, testApp } from './app.ts'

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
        headers: pageHeaders(origin, did, cookie),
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

test('logout during generation verification leaves no local link or credentials', async () => {
  const { call } = provider()
  const local = instance(async (op, args) => {
    const response = await call(op, args)
    if (op === 'applyWrites') {
      for (const key of local.db.liveKeys(['browser'])) local.db.del(key)
    }
    return response
  })
  await assert.rejects(local.login(), { status: 403 })
  assert.equal(local.link(), undefined)
  assert.deepEqual(local.db.liveKeys(['session', 'code', 'onboarding', 'unlock']), [])
})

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
  const snapshot = await open(call, did, first.link().kid, first.link().generation)
  snapshot.state.modified = 123
  await snapshot.commit()
  assert.ok((await second.login()).code)
  assert.notEqual(first.link().secret, second.link().secret)
  assert.equal(second.link().origin, second.origin)
  assert.equal(
    (await open(call, did, second.link().kid, second.link().generation)).state.modified,
    123,
  )
})

test('a missing committed head never appears empty, even with a valid marker', async () => {
  const { call, records } = provider()
  const local = instance(call)
  await local.login()
  await (await open(call, did, kid, local.link().generation)).commit()
  records.delete('head-' + hash(kid))
  await assert.rejects(open(call, did, kid, local.link().generation), { status: 503 })
  await assert.rejects(instance(call).login(), { status: 503 })
})

test('neither a matching snapshot nor a local link can replace a missing marker', async () => {
  for (const snapshot of [true, false]) {
    const { call, records } = provider()
    const local = instance(call)
    await local.login()
    if (snapshot) await (await open(call, did, kid, local.link().generation)).commit()
    else records.set('a'.repeat(64) + '-0', { value: { content: 'YQ==' } })
    records.delete('generation')
    const before = new Map(records)
    const fresh = instance(call)
    await assert.rejects(fresh.login(other), { status: 409 })
    await assert.rejects(fresh.login(), { status: 409 })
    await assert.rejects(local.login(), { status: 409 })
    assert.equal(fresh.link(), undefined)
    assert.deepEqual(records, before)
  }
})

test('verified re-login upgrades a legacy link without rotating its secret', async () => {
  const { call, records } = provider()
  const local = instance(call)
  await local.login()
  const { generation, ...legacy } = local.link()
  const marker = records.get('generation')!
  assert.equal(generation, marker.value.digest)
  local.db.set('link:' + did, legacy)
  records.delete('generation')
  await assert.rejects(local.login(), { status: 409 })
  assert.deepEqual(local.link(), legacy)
  records.set('generation', marker)
  await local.login()
  assert.deepEqual(local.link(), { ...legacy, generation })
})

test('first login reconciles a lost marker response in an empty Space', async () => {
  const { call } = provider(true)
  const local = instance(async (op, data, missing) => {
    const response = await call(op, data, missing)
    if (op === 'applyWrites') throw new Failure(503)
    return response
  })
  await local.login()
  const old = local.link()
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
    [kid, other].map((key) => verifyGeneration(call, did, key, proof, 'initialize')),
  )
  assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1)
  const failure = outcomes.find((r) => r.status === 'rejected')
  assert.equal(failure?.reason.status, 409)
})
