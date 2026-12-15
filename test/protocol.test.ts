import { initialized, marker } from './generation.ts'
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { credential } from '../src/firefox/tokens.ts'
import { Failure } from '../src/core/validation.ts'
import { hash, mac, random } from '../src/core/crypto.ts'
import { now } from '../src/core/time.ts'
import { Store } from '../src/core/store.ts'
import { type Context } from '../src/http/context.ts'
import { open } from '../src/space/publish.ts'
import { remote } from '../src/space/remote.ts'
import { space } from './benchmark.ts'
import { result, testApp, testDevice } from './app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://storage.example.org'
async function fixture(db = new Store(':memory:'), owner = 'alice', namespace = owner) {
  const account = 'did:plc:' + owner
  const key = '1700000000000-' + hash(namespace).slice(0, 22)
  const issue = await testDevice(db, origin, account, key)
  const pds = space(account, key)
  const fault = { fail: false }
  const app = testApp(db, origin, {
    getRemote: async () => async (op, args) => {
      if (op === 'applyWrites' && fault.fail) throw new Failure(503)
      return pds.call(op, args)
    },
  })
  async function run(path: string, method = 'GET', data?: unknown, headers = {}) {
    const token = await issue()
    const full = '/1.5/' + token.uid + path
    const nonce = random(),
      ts = now()
    const signature = mac(
      token.key,
      `hawk.1.header\n${ts}\n${nonce}\n${method}\n${full}\nstorage.example.org\n443\n\n\n`,
    )
    const authorization = `Hawk id="${token.id}", ts="${ts}", nonce="${nonce}", mac="${signature}"`
    return result(
      await app.request(full, {
        method,
        headers: { authorization, ...headers },
        body: JSON.stringify(data),
      }),
    )
  }
  return { ...pds, fault, run }
}

test('record IDs decode once and encoded collection names fail closed', async () => {
  const { run } = await fixture()
  const path = '/storage/tabs/a%2Fb%20%252F'
  await run(path, 'PUT', { payload: 'ok' })
  assert.equal((await run(path)).id, 'a/b %2F')
  await assert.rejects(run('/storage/%74abs'), { status: 404 })
  await assert.rejects(run('/storage/tabs/a%'), { status: 400 })
  await assert.rejects(run('/storage/tabs/a/b'), { status: 404 })
  await assert.rejects(run('/storage/tabs', 'PUT', {}), { status: 404 })
})

test('DELETE only accepts a single ids filter on a collection', async () => {
  const { run, records } = await fixture()
  await run('/storage/tabs', 'POST', [{ id: 'a' }, { id: 'b' }])
  const before = structuredClone(records)
  for (const path of [
    '/?ids=a',
    '/storage?older=1',
    '/storage?ids=a',
    '/storage/tabs?newer=0',
    '/storage/tabs?ids=a&ids=b',
    '/storage/tabs?ids=a&limit=1',
    '/storage/tabs?ids=',
    '/storage/tabs/a?ids=b',
  ]) {
    await assert.rejects(run(path, 'DELETE'), { status: 400 })
  }
  assert.deepEqual(records, before)
  await run('/storage/tabs?ids=a', 'DELETE')
  assert.deepEqual(await run('/storage/tabs'), ['b'])
})

test('stale batches cannot append or commit after replacement or a wipe', async () => {
  for (const wipe of [false, true]) {
    const { run, records, head } = await fixture()
    const path = '/storage/tabs?batch='
    await run('/storage', 'DELETE')
    const { batch } = (await run(path + 'true', 'POST', [{ id: 'a' }])) as { batch: string }
    if (wipe) await run('/storage', 'DELETE')
    else records.set(head, { ...records.get(head), prefix: random() })
    for (const suffix of ['', '&commit=true']) {
      await assert.rejects(run(path + batch + suffix, 'POST', []), { status: 412 })
    }
    assert.deepEqual(await run('/storage/tabs'), [])
  }
})

test('pending batch limits cover key rotations and all users; existing batches can finish', async () => {
  const db = new Store(':memory:')
  const path = '/storage/tabs?batch='
  const start = async (user: string, key = user) =>
    (await fixture(db, user, key)).run(path + 'true', 'POST', [])
  const first = await fixture(db)
  const { batch } = (await first.run(path + 'true', 'POST', [])) as { batch: string }
  for (let i = 1; i < 8; i++) await start('alice')
  await assert.rejects(start('alice', 'rotated'), { status: 429 })
  for (let i = 8; i < 128; i++) await start(String(i))
  await assert.rejects(start('bob'), { status: 429 })
  const { run, records } = await fixture(db)
  records.clear()
  for (const [key, value] of first.records) records.set(key, value)
  await run(path + batch, 'POST', [{ id: 'a' }])
  await run(path + batch + '&commit=true', 'POST', [])
  await start('bob')
})

test('PDS deadline covers stalled headers and body even when fetch ignores abort', async () => {
  vi.useFakeTimers()
  try {
    for (const headers of [false, true]) {
      let cancelled = false
      const fetchHandler = async () =>
        headers
          ? new Response(
              new ReadableStream({
                cancel() {
                  cancelled = true
                },
              }),
            )
          : new Promise(() => {})
      const call = await remote(
        { restore: async () => ({ did, fetchHandler }) } as unknown as Context['oauth'],
        did,
      )
      const failed = assert.rejects(call('getSpace', {}), { status: 503 })
      await vi.advanceTimersByTimeAsync(15000)
      await failed
      assert.equal(cancelled, headers)
    }
  } finally {
    vi.useRealTimers()
  }
})

test('lost final write response succeeds only for the exact attempted head', async () => {
  for (const competing of [false, true]) {
    let head = initialized(did, kid).get('head-' + hash(kid))
    const store = await open(
      async (op, args) => {
        if (op === 'getSpace')
          return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
        if (op === 'getRecord') return args.rkey === 'generation' ? marker(did, kid) : head
        const writes = args.writes as { value: Record<string, unknown> }[]
        const value = writes.at(-1)!.value
        head = { value: competing ? { ...value, prefix: random() } : value }
        throw new Failure(503)
      },
      did,
      kid,
      marker(did, kid).value.digest,
    )
    if (competing) await assert.rejects(store.commit(), { status: 503 })
    else await store.commit()
  }
})

test('TTL lasts the full interval, is hidden and never revives expired fields', async () => {
  const { run } = await fixture()
  const start = 1700000000990
  const path = '/storage/tabs/a'
  try {
    vi.setSystemTime(start)
    const modified = await run(path, 'PUT', { payload: 'old', sortindex: 7, ttl: 1 })
    vi.setSystemTime(start + 999)
    assert.deepEqual(await run(path), { id: 'a', payload: 'old', sortindex: 7, modified })
    vi.setSystemTime(start + 1000)
    await assert.rejects(run(path), { status: 404 })
    assert.deepEqual(await run('/info/collection_counts'), { tabs: 0 })
    await run(path, 'PUT', { sortindex: 2 })
    assert.equal((await run(path)).payload, '')
    await run(path, 'PUT', { ttl: 0 })
    assert.deepEqual(await run('/storage/tabs'), [])
  } finally {
    vi.useRealTimers()
  }
})

test('sparse batch merges, null resets, special keys and retry after commit failure', async () => {
  const { run, records, fault } = await fixture()
  const path = '/storage/__proto__'
  const id = 'constructor'
  await run(path + '/' + id, 'PUT', { payload: 'old', sortindex: 8, ttl: 500 })
  const before = structuredClone(records)
  const { batch } = (await run(path + '?batch=true', 'POST', [
    { id, payload: 'new', ttl: null },
  ])) as { batch: string }
  const commit = path + '?batch=' + batch + '&commit=true'
  fault.fail = true
  const final = [
    { id, sortindex: null },
    { id: '__proto__', payload: 'ok' },
  ]
  await assert.rejects(run(commit, 'POST', final), { status: 503 })
  await assert.rejects(run('/storage', 'DELETE'), { status: 503 })
  assert.deepEqual(records, before)
  fault.fail = false
  await assert.rejects(run(commit, 'POST', [{ id, sortindex: null }]), { status: 412 })
  await run(commit, 'POST', final)
  try {
    vi.setSystemTime(Date.now() + 501000)
    const row = await run(path + '/' + id)
    assert.equal(row.payload, 'new')
    assert.equal(row.sortindex, undefined)
  } finally {
    vi.useRealTimers()
  }
  assert.equal((await run(path + '/__proto__')).payload, 'ok')
  await assert.rejects(run(commit, 'POST', []), { status: 400 })
})

test('invalid BSOs fail individually but ambiguous IDs reject the entire POST', async () => {
  const { run } = await fixture()
  const path = '/storage/tabs'
  const result = await run(path, 'POST', [
    { id: 'a', payload: 'ok', modified: 'ignored' },
    { id: 'b', ttl: -1 },
    { id: 'c', ['__proto__']: {} },
  ])
  assert.deepEqual(result.success, ['a'])
  assert.deepEqual(result.failed, { b: 'invalid bso', c: 'invalid bso' })
  for (const row of [{ id: 'd', ttl: -1 }, { id: 1 }, null]) {
    await assert.rejects(run(path, 'POST', [{ id: 'd' }, row]), { status: 400 })
  }
  assert.deepEqual(await run(path), ['a'])
})

test('UTF-8 payload limits exclude metadata and count repeated batch uploads', async () => {
  const { run } = await fixture()
  const path = '/storage/tabs?batch='
  const payload = 'é'.repeat(131072)
  const post = ['a', 'b', 'c', 'd'].map((id) => ({ id, payload }))
  await assert.rejects(run(path + 'true', 'POST', [], { 'x-weave-total-records': '1001' }), {
    status: 413,
  })
  await assert.rejects(run(path + 'true', 'POST', [{ id: 'x', payload: payload + 'x' }]), {
    status: 413,
  })
  await assert.rejects(run(path + 'true', 'POST', [{ id: 'x', payload: payload + 'x', ttl: -1 }]), {
    status: 413,
  })
  const { batch } = (await run(path + 'true', 'POST', post)) as { batch: string }
  await run(path + batch, 'POST', post)
  await assert.rejects(run(path + batch, 'POST', [{ id: 'a', payload: 'x' }]), { status: 413 })
  await run(path + batch + '&commit=true', 'POST', [])
  assert.deepEqual(await run('/info/quota'), [1024, null])
})

test('malformed paths, unsafe preconditions and expired batches fail closed', async () => {
  const { run, records } = await fixture()
  const initial = structuredClone(records)
  await assert.rejects(run('/storage/tabs/%FF'), { status: 400 })
  await assert.rejects(run('/storage/tabs?newer=Infinity'), { status: 400 })
  await assert.rejects(
    run('/storage', 'DELETE', undefined, { 'x-if-unmodified-since': '9'.repeat(400) }),
    { status: 400 },
  )
  try {
    vi.setSystemTime(1700000000000)
    const { batch } = (await run('/storage/tabs?batch=true', 'POST', [{ id: 'a' }])) as {
      batch: string
    }
    vi.setSystemTime(1700007200000)
    await assert.rejects(run('/storage/tabs?batch=' + batch + '&commit=true', 'POST', []), {
      status: 400,
    })
    assert.deepEqual(records, initial)
  } finally {
    vi.useRealTimers()
  }
})

test('malformed claims, invalid link secrets and unbound credentials are rejected', async () => {
  const db = new Store(':memory:')
  const token = await (await testDevice(db, origin, did, kid))()
  const verify = () => credential(db, origin, String(token.uid), token.id)
  assert.equal((await verify()).key, token.key)
  const binding = 'hawk-grant:' + hash(token.id)
  const grant = await db.get(binding)
  const claims = JSON.parse(Buffer.from(token.id, 'base64url').toString())
  for (const id of [
    token.id + '=',
    ...[[{}, kid, claims[2], claims[3]], claims.slice(0, 3)].map((c) =>
      Buffer.from(JSON.stringify(c)).toString('base64url'),
    ),
  ]) {
    await db.set('hawk-grant:' + hash(id), grant)
    await assert.rejects(credential(db, origin, String(token.uid), id), { status: 401 })
  }
  const link = await db.get('link:' + did)
  await db.set('link:' + did, { ...link, secret: [link.secret] })
  await assert.rejects(verify(), { status: 401 })
  await db.set('link:' + did, link)
  await db.set(grant, { ...(await db.get(grant)), did: 'did:plc:other' })
  await assert.rejects(verify(), { status: 401 })
  await db.set(grant, { ...(await db.get(grant)), did })
  await db.del(binding)
  await assert.rejects(verify(), { status: 401 })
})

test('invalid Space heads fail before fetching pages or writing', async () => {
  const { run, records, head, seed, stats } = await fixture()
  await seed({
    modified: 1,
    collections: {
      ':tabs': { modified: 1, items: { ':a': { id: 'a', payload: 'ok', modified: 1 } } },
    },
  })
  const valid = records.get(head)
  for (const value of [
    {},
    { ...valid, prefix: '../other' },
    { ...valid, count: 1 },
    { ...valid, version: 0 },
  ]) {
    records.set(head, value)
    await assert.rejects(run('/storage/tabs/a', 'PUT', { payload: 'no' }), { status: 503 })
  }
  assert.equal(stats.chunks, 0)
  assert.equal(stats.writtenBytes, 0)
})

test('Sync info, recent history and a small write skip unrelated pages even with diagnostics enabled', async () => {
  const { run, seed, stats, verify } = await fixture()
  const items = Object.fromEntries(
    Array.from({ length: 300 }, (_, i) => {
      const id = String(i)
      return [':' + id, { id, modified: i + 1, payload: hash(id).repeat(100) }]
    }),
  )
  const { added } = await seed({
    modified: 300,
    collections: {
      ':history': { modified: 300, items },
      ':tabs': { modified: 1, items: { ':a': { id: 'a', payload: '旧', modified: 1 } } },
    },
  })
  assert.deepEqual(await run('/info/collections'), { history: 300, tabs: 1 })
  assert.deepEqual(await run('/info/collection_counts'), { history: 300, tabs: 1 })
  assert.deepEqual(await run('/info/collection_usage'), {
    history: (300 * 4300) / 1024,
    tabs: 3 / 1024,
  })
  assert.deepEqual(await run('/info/quota'), [(300 * 4300 + 3) / 1024, null])
  assert.equal(stats.chunks, 0)
  await run('/storage/tabs/a', 'PUT', { payload: 'new' })
  assert.equal(stats.chunks, 1)
  assert.deepEqual(await run('/storage/history?sort=newest&limit=3&offset=2'), [
    '297',
    '296',
    '295',
  ])
  assert.ok(stats.chunks > 1 && stats.chunks < added.size / 2)
  assert.deepEqual(await run('/storage/history?newer=298'), ['299', '298'])
  assert.deepEqual((await verify()).state.collections[':history'].items, items)
  assert.deepEqual(await run('/storage/history?ids=1,2&limit=1'), ['2'])
  await run('/storage/history/134', 'PUT', { payload: 'changed' })
  assert.ok(stats.chunks < added.size / 2)
  assert.equal((await verify()).state.collections[':history'].items[':134'].payload, 'changed')
  assert.deepEqual(await run('/storage/history?sort=oldest&limit=2'), ['0', '1'])
})
