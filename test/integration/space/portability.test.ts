import { keys } from '../../../src/core/keys.ts'
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { Failure } from '../../../src/core/validation.ts'
import { hash } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { verifyGeneration } from '../../../src/space/generation.ts'
import type { Call } from '../../../src/space/remote.ts'
import { open } from '../../../src/space/publish.ts'
import { browserCookie, pageHeaders, result, testApp } from '../../support/app.ts'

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

async function instance(call: Call, origin = 'https://new.example') {
  const db = new Store(':memory:')
  const cookie = await browserCookie(db, did)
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
  return { db, origin, login, link: () => db.get(keys.link(did)) }
}

test('only submitted key mismatches get recovery guidance on sign-in and pairing', async () => {
  const { call, records } = provider()
  await verifyGeneration(call, did, kid, proof, 'initialize')
  const db = new Store(':memory:')
  const origin = 'https://other.example'
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  let missing = false
  const app = testApp(db, origin, { getRemote: async () => (missing ? async () => null : call) })
  vi.stubGlobal('document', { querySelector: () => null })
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    app.request(path, { ...init, headers }),
  )
  try {
    const { post } = await import('../../../src/client/form.js')
    const finish = async (key: string) => {
      const { transaction } = await post('/begin', {})
      return post('/finish', {
        transaction,
        kid: key,
        proof,
        challenge: hash('challenge'),
        jwe: '',
      })
    }
    const pair = () => post('/pair/start', { kid, proof: hash('wrong') })
    const mismatch = /^Recovery key does not match/
    await assert.rejects(pair(), { message: /Pairing expired or unavailable/ })
    await assert.rejects(finish(other), { message: mismatch })
    await finish(kid)
    await assert.rejects(finish(other), { message: mismatch })
    await assert.rejects(pair(), { message: mismatch })
    await db.set(keys.resetPending(did), true)
    await assert.rejects(finish(kid), { message: /reset is in progress/ })
    await assert.rejects(pair(), { message: /Pairing expired or unavailable/ })
    await db.del(keys.resetPending(did))
    records.get('generation')!.value.digest = hash('changed')
    await assert.rejects(finish(kid), { message: /verify your Firefox Space/ })
    await assert.rejects(post('/pair/start', { kid, proof }), {
      message: /Pairing expired or unavailable/,
    })
    missing = true
    await assert.rejects(finish(kid), { message: /verify your Firefox Space/ })
  } finally {
    vi.unstubAllGlobals()
    await db.close()
  }
})

test('logout during generation verification leaves no local link or credentials', async () => {
  const { call } = provider()
  const local = await instance(async (op, args) => {
    const response = await call(op, args)
    if (op === 'applyWrites') {
      for (const key of await local.db.liveKeys([keys.browser.kind])) await local.db.del(key)
    }
    return response
  })
  await assert.rejects(local.login(), { status: 403 })
  assert.equal(await local.link(), undefined)
  assert.deepEqual(
    await local.db.liveKeys([
      keys.session.kind,
      keys.code.kind,
      keys.onboarding.kind,
      keys.unlock.kind,
    ]),
    [],
  )
})

test('a fresh instance recovers the same generation but issues independent credentials', async () => {
  const { call, records } = provider()
  const first = await instance(call, 'https://first.example')
  const second = await instance(call)
  await first.login()
  const marker = JSON.stringify([...records.values()])
  const initial = await first.link()
  for (const secret of [proof, initial.secret, kid]) assert.ok(!marker.includes(secret))
  await assert.rejects(second.login(other), { status: 409 })
  await assert.rejects(second.login(kid, hash('wrong')), { status: 409 })
  assert.equal(await second.link(), undefined)
  assert.equal(JSON.stringify([...records.values()]), marker)
  const snapshot = await open(call, did, initial.kid, initial.generation)
  snapshot.state.modified = 123
  await snapshot.commit()
  assert.ok((await second.login()).code)
  const recovered = await second.link()
  assert.notEqual(initial.secret, recovered.secret)
  assert.equal(recovered.origin, second.origin)
  assert.equal((await open(call, did, recovered.kid, recovered.generation)).state.modified, 123)
})

test('a missing committed head never appears empty, even with a valid marker', async () => {
  const { call, records } = provider()
  const local = await instance(call)
  await local.login()
  await (await open(call, did, kid, (await local.link()).generation)).commit()
  records.delete('head-' + hash(kid))
  await assert.rejects(open(call, did, kid, (await local.link()).generation), { status: 503 })
  await assert.rejects((await instance(call)).login(), { status: 503 })
})

test('neither a matching snapshot nor a local link can replace a missing marker', async () => {
  for (const snapshot of [true, false]) {
    const { call, records } = provider()
    const local = await instance(call)
    await local.login()
    if (snapshot) await (await open(call, did, kid, (await local.link()).generation)).commit()
    else records.set('a'.repeat(64) + '-0', { value: { content: 'YQ==' } })
    records.delete('generation')
    const before = new Map(records)
    const fresh = await instance(call)
    await assert.rejects(fresh.login(other), { status: 409 })
    await assert.rejects(fresh.login(), { status: 409 })
    await assert.rejects(local.login(), { status: 409 })
    assert.equal(await fresh.link(), undefined)
    assert.deepEqual(records, before)
  }
})

test('first login reconciles a lost marker response in an empty Space', async () => {
  const { call } = provider(true)
  const local = await instance(async (op, data, missing) => {
    const response = await call(op, data, missing)
    if (op === 'applyWrites') throw new Failure(503)
    return response
  })
  await local.login()
  const old = await local.link()
  await assert.rejects(local.login(other), { status: 409 })
  await local.login()
  assert.deepEqual(await local.link(), old)
  await (await instance(call)).login()
})

test('an unconfirmed generation write leaves no local link and can be retried', async () => {
  const { call } = provider()
  let outage = true
  const fresh = await instance(async (op, data, missing) => {
    if (outage && op === 'applyWrites') throw new Failure(503)
    return call(op, data, missing)
  })
  await assert.rejects(fresh.login(), { status: 503 })
  assert.equal(await fresh.link(), undefined)
  outage = false
  await fresh.login()
  assert.equal((await fresh.link()).kid, kid)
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
