import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { hash } from '../src/core/crypto.ts'
import { Chunks } from '../src/space/chunks.ts'
import {
  buildSnapshot,
  decodeManifest,
  emptyManifest,
  encodeManifest,
  Index,
  verifySnapshot,
} from '../src/space/manifest.ts'
import type { Snapshot } from '../src/space/snapshot.ts'

test('empty root stays inline, malformed or oversized roots fail before traversal', async () => {
  const { data, digest, added } = await buildSnapshot({ modified: 0, collections: {} })
  expect(added.size).toBe(0)
  expect(decodeManifest(data, digest)).toEqual({ modified: 0, collections: { inline: [] } })
  expect(() => decodeManifest(data, hash('wrong'))).toThrow()
  for (const collections of [
    { inline: [], height: 1 },
    { ref: 'invalid', height: 1 },
    { ref: 'a'.repeat(43) + '-' + 'b'.repeat(22), height: 0 },
    { inline: [[':bad', {}]] },
    null,
  ]) {
    const invalid = deflateRawSync(JSON.stringify({ modified: 0, collections })).toString('base64')
    expect(() => decodeManifest(invalid, hash(invalid))).toThrow()
  }
  const oversized = deflateRawSync(JSON.stringify(emptyManifest()).padEnd(40001)).toString('base64')
  expect(() => decodeManifest(oversized, hash(oversized))).toThrow()
})

test('nested roots and inline totals are checked before any reads', async () => {
  const items = { ':a': { id: 'a', payload: 'row', modified: 1, expires: 3 } }
  const { data, digest } = await buildSnapshot({
    modified: 1,
    collections: { ':tabs': { modified: 1, items } },
  })
  const reads: string[] = []
  const io = new Chunks(async (ref) => reads.push(ref))
  for (const mismatch of [
    { ids: { inline: [['a', 2]] } },
    { pages: { inline: [] } },
    { expiry: { inline: [[[3, 'a'], 2]] } },
    { ids: { ref: 'bad', height: 1 } },
    { expiry: { inline: [], extra: true } },
  ]) {
    const root = decodeManifest(data, digest)
    if (!('inline' in root.collections)) throw new Error('expected inline root')
    Object.assign(root.collections.inline[0][1], mismatch)
    expect(() => new Index(io, root, -1)).toThrow('503')
  }
  expect(reads).toEqual([])
})

test('offline round trip includes expired items; summaries use bare names and live bytes', async () => {
  const items = Object.fromEntries(
    Array.from({ length: 300 }, (_, i) => [
      ':' + i,
      { id: String(i), payload: 'é', modified: 1, expires: i + 1 },
    ]),
  )
  const state = { modified: 2, collections: { ':__proto__': { modified: 1, items } } }
  const { data, digest, added } = await buildSnapshot(state)
  const head = { manifest: data, digest }
  const fetch = async (ref: string) => ({ content: added.get(ref) })
  const result = await verifySnapshot(head, fetch)
  expect(result.state).toEqual(state)
  expect(result.refs).toEqual(new Set(added.keys()))
  const root = decodeManifest(data, digest)
  const metadata = new Index(new Chunks(async () => null), root, 150)
  expect((await metadata.summary(true)).collections.__proto__).toEqual({
    count: 300,
    bytes: 600,
    modified: 1,
  })
  const index = new Index(new Chunks(fetch), root, 150)
  expect((await index.summary()).collections.__proto__).toEqual({
    count: 150,
    bytes: 300,
    modified: 1,
  })
  expect(await index.descriptor('missing')).toBeUndefined()
  expect(await index.clear(undefined, 3)).toEqual({ modified: 3, collections: { inline: [] } })
  added.delete(added.keys().next().value!)
  await expect(verifySnapshot(head, fetch)).rejects.toMatchObject({ status: 503 })
})

test('offline verification checks ID and expiry entries against the payload', async () => {
  const items = { ':a': { id: 'a', payload: 'row', modified: 1, expires: 3 } }
  const { data, digest, added } = await buildSnapshot({
    modified: 2,
    collections: { ':tabs': { modified: 2, items } },
  })
  for (const mismatch of [{ ids: { inline: [['a', 2]] } }, { expiry: { inline: [] } }]) {
    const root = decodeManifest(data, digest)
    if (!('inline' in root.collections)) throw new Error('expected inline root')
    Object.assign(root.collections.inline[0][1], mismatch)
    const encoded = encodeManifest(root)
    await expect(
      verifySnapshot({ manifest: encoded.data, digest: encoded.digest }, async (ref) => ({
        content: added.get(ref),
      })),
    ).rejects.toMatchObject({ status: 503 })
  }
})

test('large catalogs spill, edit one descriptor, and detach without reading the payload', async () => {
  const state: Snapshot = { modified: 1, collections: {} }
  const count = 2100
  for (let i = 0; i < count; i++) {
    state.collections[':col' + i] = {
      modified: 1,
      items: { ':a': { id: 'a', payload: 'data', modified: 1 } },
    }
  }
  const { data, digest, added } = await buildSnapshot(state)
  expect(inflateRawSync(Buffer.from(data, 'base64')).length).toBeLessThanOrEqual(40000)
  const root = decodeManifest(data, digest)
  expect('ref' in root.collections).toBe(true)
  const io = new Chunks(async (ref) => ({ content: added.get(ref) }))
  const index = new Index(io, root, -1)
  const next = await index.edit(
    'col42',
    new Map([['a', { id: 'a', payload: 'b', modified: 2 }]]),
    2,
  )
  const updated = new Index(io, next, -1)
  expect((await updated.summary()).bytes).toBe(count * 4 - 3)
  for await (const ref of updated.refs('col43')) added.delete(ref)
  const cleared = await updated.clear('col43', 3)
  const encoded = encodeManifest(cleared)
  const final = new Index(io, decodeManifest(encoded.data, encoded.digest), -1)
  expect(await final.descriptor('col43')).toBeUndefined()
  expect((await final.summary()).bytes).toBe(count * 4 - 7)
  for await (const ref of final.refs()) {
    if (!io.added.delete(ref)) expect(added.delete(ref)).toBe(true)
  }
  expect(io.added.size).toBe(0)
  expect(new Set(added.keys())).toEqual(io.retired)
})
