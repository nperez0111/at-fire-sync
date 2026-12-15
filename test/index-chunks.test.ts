import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { Chunks } from '../src/space/chunks.ts'
import { random } from '../src/core/crypto.ts'

test('one open shares six cold GET slots and coalesces overlapping reads', async () => {
  const writer = new Chunks(async () => null)
  const refs = Array.from({ length: 30 }, (_, i) => writer.put(Buffer.from(`${i}`)))
  let active = 0,
    peak = 0,
    calls = 0
  const reader = new Chunks(async (ref) => {
    calls++
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setImmediate(resolve))
    active--
    return { content: writer.added.get(ref) }
  })
  const groups = await Promise.all(
    [refs, refs.toReversed()].map((group) => Promise.all(group.map((ref) => reader.get(ref)))),
  )
  expect(calls).toBe(refs.length)
  expect(peak).toBe(6)
  expect(groups[0]).toEqual(groups[1].reverse())
  groups[0][0].fill(0)
  expect(groups[1][0].toString()).toBe('0')
})

test('raw digest, canonical encoding, private suffix and per-node size are enforced', async () => {
  const writer = new Chunks(async () => null)
  const raw = Buffer.alloc(48000, 0xff)
  const ref = writer.put(raw)
  expect(ref.slice(0, 43)).toBe(createHash('sha256').update(raw).digest('base64url'))
  expect(writer.put(raw)).not.toBe(ref)
  expect(() => writer.put(Buffer.alloc(48001))).toThrow()
  expect(() => writer.put(Buffer.alloc(0))).toThrow()
  const content = writer.added.get(ref)!
  for (const invalid of [null, {}, { content: content + '=' }, { content: 'AA==' }])
    await expect(new Chunks(async () => invalid).get(ref)).rejects.toMatchObject({ status: 503 })
  let reads = 0
  const reader = new Chunks(async () => {
    reads++
    return { content }
  })
  await expect(reader.get(ref + '-')).rejects.toMatchObject({ status: 503 })
  expect(reads).toBe(0)
  expect(await reader.get(ref)).toEqual(raw)
  writer.retire(ref)
  expect(writer.added.has(ref)).toBe(false)
  expect(writer.retired.size).toBe(0)
  reader.retire(ref)
  expect(reader.retired.has(ref)).toBe(true)
})

test('staged writes enter the bounded namespace cache only on confirmation', async () => {
  const namespace = random()
  const writer = new Chunks(async () => null, namespace)
  const refs = Array.from({ length: 4097 }, () => writer.put(Buffer.from('data')))
  const reader = new Chunks(async () => null, namespace)
  const last = refs.at(-1)!
  await expect(reader.get(last)).rejects.toMatchObject({ status: 503 })
  writer.remember()
  await expect(reader.get(refs[0])).rejects.toMatchObject({ status: 503 })
  expect((await reader.get(last)).toString()).toBe('data')
  await expect(new Chunks(async () => null, random()).get(last)).rejects.toMatchObject({
    status: 503,
  })
})
