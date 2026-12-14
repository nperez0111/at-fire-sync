import { marker } from './generation.ts'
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
import { type Snapshot } from '../src/space/snapshot.ts'
import * as spaces from '../src/space/publish.ts'
import { result, testApp, testDevice } from './app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://storage.example.org'
function fixture(db = new Store(':memory:'), owner = 'alice', namespace = owner) {
  const state: Snapshot = { modified: 0, collections: {} }
  const store = {
    state,
    owner,
    revision: '',
    usage: { bytes: 0, limit: 100, manifest: 0, manifestLimit: 100 },
    commit: async () => {},
  }
  const key = '1700000000000-' + hash(namespace).slice(0, 22)
  const issue = testDevice(db, origin, 'did:plc:' + owner, key)
  const app = testApp(db, origin, { getRemote: async () => async () => null })
  async function run(path: string, method = 'GET', data?: unknown, headers = {}) {
    const token = issue()
    const full = '/1.5/' + token.uid + path
    const nonce = random(),
      ts = now()
    const signature = mac(
      token.key,
      `hawk.1.header\n${ts}\n${nonce}\n${method}\n${full}\nstorage.example.org\n443\n\n\n`,
    )
    const authorization = `Hawk id="${token.id}", ts="${ts}", nonce="${nonce}", mac="${signature}"`
    const snapshot = vi.spyOn(spaces, 'open').mockResolvedValue(store)
    try {
      return await result(
        await app.request(full, {
          method,
          headers: { authorization, ...headers },
          body: JSON.stringify(data),
        }),
      )
    } finally {
      snapshot.mockRestore()
    }
  }
  return { state, store, run }
}

test('record IDs decode once and encoded collection names fail closed', async () => {
  const { run } = fixture()
  const path = '/storage/tabs/a%2Fb%20%252F'
  await run(path, 'PUT', { payload: 'ok' })
  assert.equal((await run(path)).id, 'a/b %2F')
  await assert.rejects(run('/storage/%74abs'), { status: 404 })
  await assert.rejects(run('/storage/tabs/a%'), { status: 400 })
  await assert.rejects(run('/storage/tabs/a/b'), { status: 404 })
  await assert.rejects(run('/storage/tabs', 'PUT', {}), { status: 404 })
})

test('DELETE only accepts a single ids filter on a collection', async () => {
  const { run, state } = fixture()
  await run('/storage/tabs', 'POST', [{ id: 'a' }, { id: 'b' }])
  const before = JSON.stringify(state)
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
  assert.equal(JSON.stringify(state), before)
  await run('/storage/tabs?ids=a', 'DELETE')
  assert.deepEqual(await run('/storage/tabs'), ['b'])
})

test('stale batches cannot append or commit after replacement or a wipe', async () => {
  for (const wipe of [false, true]) {
    const { run, store } = fixture()
    const path = '/storage/tabs?batch='
    store.revision = '1:old'
    const { batch } = (await run(path + 'true', 'POST', [{ id: 'a' }])) as { batch: string }
    if (wipe) await run('/storage', 'DELETE')
    store.revision = wipe ? '2:wiped' : '1:replacement'
    for (const suffix of ['', '&commit=true']) {
      await assert.rejects(run(path + batch + suffix, 'POST', []), { status: 412 })
    }
    assert.deepEqual(await run('/storage/tabs'), [])
  }
})

test('pending batch limits cover key rotations and all users; existing batches can finish', async () => {
  const db = new Store(':memory:')
  const path = '/storage/tabs?batch='
  const start = (user: string, key = user) => fixture(db, user, key).run(path + 'true', 'POST', [])
  const { batch } = (await start('alice')) as { batch: string }
  for (let i = 1; i < 8; i++) await start('alice')
  await assert.rejects(start('alice', 'rotated'), { status: 429 })
  for (let i = 8; i < 128; i++) await start(String(i))
  await assert.rejects(start('bob'), { status: 429 })
  const { run } = fixture(db)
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
    let head: { value: Record<string, unknown> } | null = null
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
  const { run, state } = fixture()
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
    assert.equal(state.collections[':tabs'].items[':a'].payload, '')
    await run(path, 'PUT', { ttl: 0 })
    assert.deepEqual(await run('/storage/tabs'), [])
  } finally {
    vi.useRealTimers()
  }
})

test('sparse batch merges, null resets, special keys and retry after commit failure', async () => {
  const { run, state, store } = fixture()
  const path = '/storage/__proto__'
  const id = 'constructor'
  await run(path + '/' + id, 'PUT', { payload: 'old', sortindex: 8, ttl: 500 })
  const before = JSON.stringify(state)
  const { batch } = (await run(path + '?batch=true', 'POST', [
    { id, payload: 'new', ttl: null },
  ])) as { batch: string }
  const commit = path + '?batch=' + batch + '&commit=true'
  store.commit = async () => {
    throw new Failure(503)
  }
  await assert.rejects(run(commit, 'POST', [{ id, sortindex: null }]), { status: 503 })
  await assert.rejects(run('/storage', 'DELETE'), { status: 503 })
  assert.equal(JSON.stringify(state), before)
  store.commit = async () => {}
  await run(commit, 'POST', [
    { id, sortindex: null },
    { id: '__proto__', payload: 'ok' },
  ])
  const row = state.collections[':__proto__'].items[':constructor']
  assert.equal(row.payload, 'new')
  assert.equal(row.sortindex, undefined)
  assert.equal(row.expires, undefined)
  assert.equal(state.collections[':__proto__'].items[':__proto__'].payload, 'ok')
  await assert.rejects(run(commit, 'POST', []), { status: 400 })
})

test('invalid BSOs fail individually but ambiguous IDs reject the entire POST', async () => {
  const { run } = fixture()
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
  const { run } = fixture()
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
  const { run, state } = fixture()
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
    assert.equal(state.modified, 0)
  } finally {
    vi.useRealTimers()
  }
})

test('malformed claims, invalid link secrets and unbound credentials are rejected', () => {
  const db = new Store(':memory:')
  const token = testDevice(db, origin, did, kid)()
  const verify = () => credential(db, origin, String(token.uid), token.id)
  assert.equal(verify().key, token.key)
  const binding = 'hawk-grant:' + hash(token.id)
  const grant = db.get(binding)
  const claims = JSON.parse(Buffer.from(token.id, 'base64url').toString())
  for (const id of [
    token.id + '=',
    ...[[{}, kid, claims[2], claims[3]], claims.slice(0, 3)].map((c) =>
      Buffer.from(JSON.stringify(c)).toString('base64url'),
    ),
  ]) {
    db.set('hawk-grant:' + hash(id), grant)
    assert.throws(() => credential(db, origin, String(token.uid), id), { status: 401 })
  }
  const link = db.get('link:' + did)
  db.set('link:' + did, { ...link, secret: [link.secret] })
  assert.throws(verify, { status: 401 })
  db.set('link:' + did, link)
  db.set(grant, { ...db.get(grant), did: 'did:plc:other' })
  assert.throws(verify, { status: 401 })
  db.set(grant, { ...db.get(grant), did })
  db.del(binding)
  assert.throws(verify, { status: 401 })
})

test('invalid Space heads, oversized chunks and corrupt snapshots fail before writes', async () => {
  const content = Buffer.from('{}').toString('base64')
  const oversized = Buffer.from('{}'.padEnd(48001)).toString('base64')
  const corrupt = Buffer.from('{"__proto__":{}}').toString('base64')
  const array = Buffer.from('[]').toString('base64')
  function head(chunk: string) {
    const chunks = [hash(chunk) + '-' + random().slice(0, 22)]
    const manifest = JSON.stringify({
      modified: 1,
      collections: { ':tabs': { modified: 1, chunks } },
    })
    return { format: 2, prefix: random(), version: 1, manifest, digest: hash(manifest) }
  }
  for (const [value, chunk] of [
    [{}, content],
    [head(corrupt), corrupt],
    [head(array), array],
    [head(oversized), oversized],
    [{ ...head(content), prefix: '../other' }, content],
    [{ ...head(content), count: 1 }, content],
  ] as const) {
    const call = async (op: string, args: Record<string, unknown>) => {
      if (op === 'getSpace')
        return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
      assert.equal(op, 'getRecord')
      if (args.rkey === 'generation') return marker(did, kid)
      return { value: String(args.rkey).startsWith('head-') ? value : { content: chunk } }
    }
    await assert.rejects(open(call, did, kid, marker(did, kid).value.digest), { status: 503 })
  }
})
