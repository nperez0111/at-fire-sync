import { expect, test } from 'vitest'
import { convert, recover } from '../scripts/convert-space.ts'
import { keys } from '../src/core/keys.ts'
import { generationDigest } from '../src/space/generation.ts'
import { encode } from '../scripts/format-two.ts'
import { Store } from '../src/core/store.ts'
import { hash, random } from '../src/core/crypto.ts'
import { collection } from '../src/space/personal.ts'
import { readSnapshot } from '../src/space/publish.ts'
import type { Call } from '../src/space/remote.ts'

function fixture() {
  const db = new Store(':memory:')
  const did = 'did:example:alice'
  const kid = '1234567890123-abcdefghijklmnopqrstuv'
  const link = { did, kid, generation: generationDigest(did, kid, hash('fixture')) }
  const key = 'head-' + hash(link.kid)
  const state = {
    modified: 55,
    collections: {
      ':empty': { modified: 32, items: {} },
      ':history': {
        modified: 52,
        items: Object.fromEntries(
          Array.from({ length: 120 }, (_, i) => [
            ':' + i,
            {
              id: String(i),
              modified: 50 - i / 10,
              sortindex: i,
              expires: 100 + i,
              payload: random().repeat(110),
            },
          ]),
        ),
      },
    },
  }
  const old = encode(state, new Map())
  const records = new Map<string, any>()
  records.set('generation', { $type: collection, version: 1, digest: link.generation })
  records.set('passkey', { unrelated: true })
  records.set(key + '-9', { $type: collection, version: 9 })
  records.set(key, {
    $type: collection,
    format: 2,
    version: 9,
    prefix: random(),
    manifest: old.data,
    digest: hash(old.data),
  })
  for (const [id, content] of old.added)
    records.set('chunk-' + hash(link.kid) + '-' + id, { $type: collection, content })
  const call: Call = async (op, args) => {
    if (op === 'getSpace')
      return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
    if (op === 'getRecord')
      return records.has(String(args.rkey)) ? { value: records.get(String(args.rkey)) } : null
    if (op === 'listRecords')
      return { records: [...records.keys()].map((rkey) => ({ rkey, collection, cid: 'test' })) }
    expect(op).toBe('applyWrites')
    const writes = args.writes as { rkey: string; $type: string; value: unknown }[]
    for (const w of writes)
      if (records.has(w.rkey) === w.$type.endsWith('#create')) throw Error('conflict')
    for (const w of writes)
      if (w.value) records.set(w.rkey, w.value)
      else records.delete(w.rkey)
  }
  return { db, call, records, key, state, link }
}

const origin = 'https://sync.example.org'

test('unlinked recovery needs a live matching proof, grant and no pending reset or link', async () => {
  const { db, call, link, records } = fixture()
  const before = structuredClone(records)
  const { did } = link
  const hint = { ...link, origin }
  const key = 'recover2:' + did
  const run = () => recover(db, call, did, origin, 'apply')
  try {
    await db.set(key, hint)
    await expect(run()).rejects.toThrow()
    await db.set(keys.at(did), { fixture: true })
    await db.set(key, hint, -1)
    await expect(run()).rejects.toThrow()
    for (const change of [
      { did: 'did:example:bob' },
      { origin: 'https://other.example.org' },
      { generation: hash('stale') },
      { kid: '1234567890124-abcdefghijklmnopqrstuv' },
    ]) {
      await db.set(key, { ...hint, ...change })
      await expect(run()).rejects.toThrow()
    }
    await db.set(key, hint)
    for (const blocker of [keys.link(did), keys.resetPending(did)]) {
      await db.set(blocker, true)
      await expect(run()).rejects.toThrow()
      await db.del(blocker)
    }
    expect(await recover(db, call, did, origin, 'check')).toBe('ready')
    expect(await db.get(key)).toEqual(hint)
    expect(await db.keys('convert3:', 'convert3;')).toEqual([])
    expect(records).toEqual(before)
  } finally {
    await db.close()
  }
})

test.each(['cleanup', 'rollback'] as const)(
  'unlinked lost publish resumes through %s without hint',
  async (end) => {
    const { db, call, link, records, key, state } = fixture()
    const { did } = link
    const before = structuredClone(records)
    const lost: Call = async (...args) => {
      const result = await call(...args)
      if (args[0] === 'applyWrites' && records.get(key).format === 3) throw Error('lost')
      return result
    }
    try {
      await db.set(keys.at(did), { fixture: true })
      await db.set('recover2:' + did, { ...link, origin }, 86400)
      await expect(recover(db, lost, did, origin, 'apply')).rejects.toThrow('lost')
      expect(await db.get('recover2:' + did)).toBeUndefined()
      expect(await db.keys('convert3:', 'convert3;')).toHaveLength(1)
      await expect(recover(db, call, did, 'https://other.example.org', 'apply')).rejects.toThrow()
      await expect(convert(db, call, link, 'apply')).rejects.toThrow()
      expect(await recover(db, call, did, origin, 'check')).toBe('pending-verification')
      expect(await recover(db, call, did, origin, 'apply')).toBe('verified')
      for (const id of before.keys()) expect(records.has(id)).toBe(true)
      expect((await readSnapshot(async (id) => records.get(id), key)).state).toEqual(state)
      expect(await recover(db, call, did, origin, end)).toBe(
        end === 'cleanup' ? 'cleaned' : 'rolled-back',
      )
      expect(records.get(key).format).toBe(end === 'cleanup' ? 3 : 2)
      expect(await db.get(keys.link(did))).toBeUndefined()
      expect(await db.keys('convert3:', 'convert3;')).toEqual([])
      await expect(recover(db, call, did, origin, 'apply')).rejects.toThrow()
    } finally {
      await db.close()
    }
  },
)

test('one-off conversion preserves every row and timestamp and resumes a lost commit', async () => {
  const { db, call, records, key, state, link } = fixture()
  const before = structuredClone(records)
  expect(await convert(db, call, link, 'check')).toBe('ready')
  expect(records).toEqual(before)
  const lost: Call = async (...args) => {
    const result = await call(...args)
    if (args[0] === 'applyWrites' && records.get(key).format === 3) throw Error('lost')
    return result
  }
  await expect(convert(db, lost, link, 'apply')).rejects.toThrow('lost')
  expect(await convert(db, call, link, 'check')).toBe('pending-verification')
  await expect(convert(db, call, link, 'cleanup')).rejects.toThrow()
  expect(await convert(db, call, link, 'apply')).toBe('verified')
  expect(records.get(key).version).toBe(10)
  for (const id of before.keys()) expect(records.has(id)).toBe(true)
  expect(await convert(db, call, link, 'cleanup')).toBe('cleaned')
  expect(await convert(db, call, link, 'apply')).toBe('current')
  expect((await readSnapshot(async (id) => records.get(id), key)).state).toEqual(state)
  for (const id of before.keys()) if (id.startsWith('chunk-')) expect(records.has(id)).toBe(false)
  expect(records.get('passkey')).toEqual(before.get('passkey'))
  await db.close()
})

test('lost staging response resumes without duplicate chunks; stale grants cannot publish', async () => {
  const { db, call, records, key, link } = fixture()
  const lost: Call = async (...args) => {
    const value = await call(...args)
    if (args[0] === 'applyWrites') throw Error('lost')
    return value
  }
  await expect(convert(db, lost, link, 'apply')).rejects.toThrow('lost')
  expect(records.get(key).format).toBe(2)
  await expect(convert(db, call, { ...link, generation: hash('wrong') }, 'apply')).rejects.toThrow()
  expect(await convert(db, call, link, 'apply')).toBe('converted')
  await db.close()
})

test('rollback preserves the old manifest and refuses to discard subsequent Sync writes', async () => {
  const { db, call, records, key, link } = fixture()
  const old = records.get(key)
  const chunks = () => [...records.keys()].filter((id) => id.startsWith('chunk-')).sort()
  const original = chunks()
  await convert(db, call, link, 'apply')
  const target = records.get(key)
  records.set(key, { ...target, version: 11 })
  records.set(key + '-11', { $type: collection, version: 11 })
  await expect(convert(db, call, link, 'rollback')).rejects.toThrow()
  records.delete(key + '-11')
  records.set(key, target)
  const lost: Call = async (...args) => {
    const result = await call(...args)
    if (args[0] === 'applyWrites' && chunks().length === original.length) throw Error('lost')
    return result
  }
  await expect(convert(db, lost, link, 'rollback')).rejects.toThrow('lost')
  expect(await convert(db, call, link, 'rollback')).toBe('rolled-back')
  expect(chunks()).toEqual(original)
  expect(records.get(key)).toMatchObject({ format: 2, version: 11, manifest: old.manifest })
  expect(await convert(db, call, link, 'check')).toBe('ready')
  await db.close()
})

test('reports staging capacity before writes and recovers after quota denial', async () => {
  const { db, call, records, key, link } = fixture()
  let report
  await convert(db, call, link, 'check', (metrics) => {
    report = metrics
  })
  expect(report).toMatchObject({ records: records.size, writeBatches: 3 })
  const denied: Call = async (...args) => {
    if (args[0] === 'applyWrites') throw Error('quota')
    return call(...args)
  }
  await expect(convert(db, denied, link, 'apply')).rejects.toThrow('quota')
  expect(records.get(key).format).toBe(2)
  expect(await convert(db, call, link, 'check')).toBe('pending')
  expect(await convert(db, call, link, 'apply')).toBe('converted')
  await db.close()
})

test('failed staging verification leaves the source live', async () => {
  const { db, call, records, key, link } = fixture()
  const before = new Set(records.keys())
  const corrupt: Call = async (op, args, missing) =>
    op === 'getRecord' && !before.has(String(args.rkey))
      ? { value: { $type: collection, content: 'YQ==' } }
      : call(op, args, missing)
  await expect(convert(db, corrupt, link, 'apply')).rejects.toThrow()
  expect(records.get(key).format).toBe(2)
  expect(records.has(key + '-10')).toBe(false)
  await db.close()
})
