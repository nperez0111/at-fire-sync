import assert from 'node:assert/strict'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { test } from 'vitest'
import {
  createSpaceStorage,
  deriveSpaceProof,
  type SpaceStorageOptions,
} from '../../../packages/client/space.js'
import { SyncConflictError } from '../../../packages/client/storage.js'
import { hash } from '../../../src/core/crypto.ts'
import { collection, ref } from '../../../src/space/personal.ts'
import { marker } from '../../support/generation.ts'
import { space } from '../../support/space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const keyId = '1700000000000-' + 'A'.repeat(22)
const proof = hash('proof')

function fixture(spaceType?: string) {
  const pds = space(did, keyId)
  const generation = marker(did, keyId, proof).value
  const policy = {
    space: spaceType ? `at:space/${did}/${spaceType}/firefox` : ref(did),
    policy: { $type: 'com.atproto.personalspace.policy' },
  }
  const type = spaceType ? 'org.example.test.snapshot' : collection
  const request: SpaceStorageOptions['request'] = async (path, init) => {
    assert.equal(init.method, 'GET')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.body, undefined)
    assert.ok(!path.includes(proof))
    const url = new URL(path, 'https://pds.example')
    const args = Object.fromEntries(url.searchParams)
    if (url.pathname === '/xrpc/com.atproto.space.getSpace') {
      assert.deepEqual(args, { space: policy.space })
      return Response.json(policy)
    }
    assert.equal(url.pathname, '/xrpc/com.atproto.space.getRecord')
    const { rkey } = args
    assert.deepEqual(args, { space: policy.space, repo: did, collection: type, rkey })
    if (rkey.startsWith('chunk-')) pds.reads.push(rkey)
    const record = rkey === 'generation' ? generation : pds.records.get(rkey)
    if (!record) return Response.json({ error: 'RecordNotFound' }, { status: 404 })
    return Response.json({ value: { ...record, $type: type } })
  }
  const options = { did, keyId, proof, request, spaceType }
  const storage = createSpaceStorage(options)
  return { ...pds, options, storage, generation, policy }
}

test('direct PDS reads use the configured Space, binding proof and format 3 wire paths', async () => {
  const k = Buffer.alloc(64).toString('base64url')
  assert.equal(await deriveSpaceProof('1700000000000-' + k), hash('AT Firefox binding v1:' + k))
  const f = fixture('org.example.test.private')
  await f.seed({
    modified: 3,
    collections: {
      ':bookmarks': {
        modified: 3,
        items: {
          ':z': { id: 'z', payload: 'z', modified: 3, sortindex: -1 },
          ':y': { id: 'y', payload: 'y', modified: 3, expires: 1 },
          ':x,y': { id: 'x,y', payload: 'x', modified: 3 },
          ':a': { id: 'a', payload: 'a', modified: 1 },
        },
      },
    },
  })
  const snap = await f.storage.open(keyId)
  assert.ok(!('commit' in snap))
  assert.deepEqual([...snap.collections], [['bookmarks', 3]])
  assert.equal(f.reads.length, 0)
  const first = await snap.page('bookmarks', { after: 1, limit: 1 })
  assert.deepEqual(first.items, [{ id: 'z', payload: 'z', modified: 3, sortindex: -1 }])
  assert.ok(first.next)
  await assert.rejects(snap.page('bookmarks', { cursor: first.next }))
  await assert.rejects(snap.page('tabs', { after: 1, cursor: first.next }))
  const tail = await snap.page('bookmarks', { after: 1, cursor: first.next })
  assert.deepEqual(tail, { items: [{ id: 'x,y', payload: 'x', modified: 3 }] })
  const rows = await snap.getMany('bookmarks', ['z', 'x,y', 'missing', 'z', 'y'])
  assert.deepEqual([...rows.values()], [...tail.items, ...first.items])
  assert.equal(f.reads.length, 3)
})

test('opening an external catalog checks child bounds without reading payloads', async () => {
  const f = fixture()
  const collections = Object.fromEntries(
    Array.from({ length: 180 }, (_, i) => [
      ':collection' + i,
      { modified: i, items: { ':item': { id: 'item', modified: i, payload: 'sample' } } },
    ]),
  )
  await f.seed({ modified: 180, collections })
  const snap = await f.storage.open(keyId)
  assert.equal(snap.collections.size, 180)
  assert.ok(f.reads.length > 1 && f.reads.length < 10)
  assert.equal((await snap.page('collection179')).items[0].payload, 'sample')
  const head = f.records.get(f.head)
  const root = JSON.parse(inflateRawSync(Buffer.from(head.manifest, 'base64')).toString())
  const catalog = JSON.parse(Buffer.from(f.records.get(f.reads[0]).content, 'base64').toString())
  catalog[1][0][3]++
  const raw = JSON.stringify(catalog)
  const ref = hash(raw) + '-' + 'a'.repeat(22)
  f.records.set(`chunk-${hash(keyId)}-${ref}`, { content: Buffer.from(raw).toString('base64') })
  root.collections.ref = ref
  head.manifest = deflateRawSync(JSON.stringify(root)).toString('base64')
  head.digest = hash(head.manifest)
  await assert.rejects(f.storage.open(keyId), /Invalid Space snapshot/)
})

test('external indexes seek directly to recent and scattered hits and verify split UTF-8 payloads', async () => {
  const f = fixture()
  const items = Object.fromEntries(
    Array.from({ length: 3000 }, (_, i) => {
      const id = 'id' + String(i).padStart(4, '0')
      return [':' + id, { id, modified: i, payload: 'x'.repeat(3000) }]
    }),
  )
  const large = '📚'.repeat(32000)
  items[':id2999'].payload = large
  await f.seed({ modified: 3000, collections: { ':history': { modified: 3000, items } } })
  const snap = await f.storage.open(keyId)
  assert.equal(f.reads.length, 0)
  const first = await snap.page('history', { limit: 1 })
  assert.equal(first.items[0].payload, large)
  assert.ok(first.next)
  assert.ok(f.reads.length <= 6)
  f.reads.length = 0
  const rows = await snap.getMany('history', ['id0000', 'id0001', 'id2999'])
  assert.equal(rows.size, 3)
  assert.equal(rows.get('id2999')?.payload, large)
  assert.equal(new Set(f.reads).size, f.reads.length)
  assert.ok(f.reads.length <= 12)
  const next = await snap.page('history', { cursor: first.next })
  assert.equal(next.items[0].id, 'id2998')
  assert.equal(next.items.length, 100)
  f.records.get(f.reads.at(-1)!).content = 'AAAA'
  await assert.rejects(snap.page('history', { cursor: first.next }))
})

test('bounded scans resume across fully expired pages without returning a partial restore', async () => {
  const f = fixture()
  const items = Object.fromEntries(
    Array.from({ length: 20 }, (_, i) => {
      const id = 'row' + i
      return [':' + id, { id, modified: i, payload: 'x'.repeat(25000), expires: i ? 1 : 4e9 }]
    }),
  )
  await f.seed({ modified: 20, collections: { ':tabs': { modified: 20, items } } })
  const snap = await f.storage.open(keyId)
  const first = await snap.page('tabs')
  assert.deepEqual(first.items, [])
  assert.ok(first.next)
  assert.equal(f.reads.length, 1)
  const last = await snap.page('tabs', { cursor: first.next })
  assert.deepEqual(
    last.items.map((r) => r.id),
    ['row0'],
  )
  assert.equal(last.next, undefined)
})

test('policy, generation and pinned head are mandatory on each read', async () => {
  const f = fixture()
  const snap = await f.storage.open(keyId)
  f.policy.policy.$type = 'other'
  await assert.rejects(snap.page('tabs'))
  f.policy.policy.$type = 'com.atproto.personalspace.policy'
  f.generation.digest = hash('another')
  await assert.rejects(snap.getMany('crypto', ['keys']))
  f.generation.digest = marker(did, keyId, proof).value.digest
  const head = f.records.get(f.head)
  head.version++
  await assert.rejects(snap.page('tabs'), SyncConflictError)
  head.format = 4
  await assert.rejects(f.storage.open(keyId))
  head.format = 3
  head.digest = hash('wrong')
  await assert.rejects(f.storage.open(keyId))
  f.records.delete(f.head)
  await assert.rejects(f.storage.open(keyId), /404/)
})

test('rejects inconsistent directories, oversized responses and oversized raw manifests', async () => {
  const f = fixture()
  await f.seed({
    modified: 1,
    collections: {
      ':forms': { modified: 1, items: { ':a': { id: 'a', modified: 1, payload: 'data' } } },
    },
  })
  const head = f.records.get(f.head)
  const root = JSON.parse(inflateRawSync(Buffer.from(head.manifest, 'base64')).toString())
  root.collections.inline[0][1].ids.inline[0][1] = 0
  const set = (raw: string) => {
    head.manifest = deflateRawSync(raw).toString('base64')
    head.digest = hash(head.manifest)
  }
  set(JSON.stringify(root))
  const snap = await f.storage.open(keyId)
  await assert.rejects(snap.getMany('forms', ['a']))
  set(' '.repeat(40000) + JSON.stringify(root))
  await assert.rejects(f.storage.open(keyId))
  const storage = createSpaceStorage({
    ...f.options,
    request: async () => new Response(' '.repeat(1_000_001)),
  })
  await assert.rejects(storage.open(keyId), /Invalid Space snapshot/)
  await assert.rejects(snap.page('forms', { signal: AbortSignal.abort() }), { name: 'AbortError' })
})
