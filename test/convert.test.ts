import { expect, test } from 'vitest'
import { convert, recover } from '../scripts/convert-space.ts'
import { recoverySucceeded } from '../scripts/inventory.ts'
import { keys } from '../src/core/keys.ts'
import { generationDigest, verifyGeneration } from '../src/space/generation.ts'
import { encode, restore } from '../scripts/format-two.ts'
import { Store } from '../src/core/store.ts'
import { hash, random } from '../src/core/crypto.ts'
import { collection } from '../src/space/personal.ts'
import { readSnapshot } from '../src/space/publish.ts'
import type { Call } from '../src/space/remote.ts'

test('format two rejects invalid collection keys and future revisions before reading chunks', async () => {
  const chunks = [hash('chunk') + '-' + 'a'.repeat(22)]
  for (const [name, modified] of [
    ['__proto__', 1],
    ['history', 1],
    [':history', 2],
  ] as const) {
    const data = JSON.stringify({ modified: 1, collections: { [name]: { modified, chunks } } })
    let reads = 0
    await expect(restore(data, hash(data), async () => ++reads)).rejects.toThrow()
    expect(reads).toBe(0)
  }
})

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

function markerOnly(backup = false) {
  const f = fixture()
  for (const id of f.records.keys()) if (id !== 'generation') f.records.delete(id)
  const bytes = (size: number) => Buffer.alloc(size, 7).toString('base64url')
  if (backup)
    f.records.set('passkey-' + hash(origin), {
      $type: collection,
      version: 2,
      entries: [
        {
          name: 'test',
          envelope: { id: bytes(20), salt: bytes(32), iv: bytes(12), ciphertext: bytes(116) },
        },
      ],
    })
  return { ...f, link: { ...f.link, origin } }
}

test.each([false, true])(
  'marker-only initialization is journaled and usable by generation verification (backup: %s)',
  async (backup) => {
    const { db, call, records, key, link } = markerOnly(backup)
    const before = structuredClone(records)
    const lost: Call = async (...args) => {
      const result = await call(...args)
      if (args[0] === 'applyWrites' && records.has(key)) {
        expect(await phase(db)).toBe('publish-intent')
        expect(records.get(key + '-1')).toMatchObject({ version: 1 })
        expect(records.get(`guard-${hash(link.kid)}-${records.get(key).prefix}`)).toMatchObject({
          version: 1,
        })
        throw Error('lost')
      }
      return result
    }
    try {
      expect(await convert(db, call, link, 'check')).toBe('ready')
      expect(records).toEqual(before)
      expect(await db.keys('convert3:', 'convert3;')).toEqual([])
      await expect(convert(db, lost, link, 'apply')).rejects.toThrow('lost')
      expect(await convert(db, call, link, 'check')).toBe('pending-verification')
      await expect(convert(db, call, link, 'cleanup')).rejects.toThrow()
      expect(await convert(db, call, link, 'apply')).toBe('verified')
      expect(await convert(db, call, link, 'check')).toBe('verified')
      expect(await convert(db, call, link, 'cleanup')).toBe('cleaned')
      expect(await convert(db, call, link, 'check')).toBe('current')
      expect(await db.keys('convert3:', 'convert3;')).toEqual([])
      expect(records.size).toBe(before.size + 3)
      for (const [id, value] of before) expect(records.get(id)).toEqual(value)
      const verified = await verifyGeneration(call, link.did, link.kid, hash('fixture'), 'existing')
      expect(verified?.head).toMatchObject({ format: 3, version: 1 })
      expect((await readSnapshot(async (id) => records.get(id), key)).state).toEqual({
        modified: 0,
        collections: {},
      })
    } finally {
      await db.close()
    }
  },
)

test('missing head fails closed on malformed markers, invalid passkeys and any other remnant', async () => {
  const { db, call, records, key, link } = markerOnly(true)
  const passkey = 'passkey-' + hash(origin)
  const before = structuredClone(records)
  try {
    await db.set(keys.at(link.did), { fixture: true })
    await db.set('recover2:' + link.did, link)
    for (const [id, value] of [
      ['generation', { ...before.get('generation'), digest: hash('other') }],
      ['generation', { ...before.get('generation'), prefix: random() }],
      ['generation', { ...before.get('generation'), unexpected: true }],
      [passkey, { ...before.get(passkey), entries: [] }],
      ['passkey-' + hash('other'), before.get(passkey)],
      ...[key + '-1', key + '-9', 'chunk-orphan', 'guard-orphan', 'head-other', 'passkey'].map(
        (k) => [k, { $type: collection }],
      ),
    ] as [string, unknown][]) {
      records.set(id, value)
      const damaged = structuredClone(records)
      await expect(convert(db, call, link, 'check')).rejects.toThrow()
      await expect(convert(db, call, link, 'apply')).rejects.toThrow()
      await expect(recover(db, call, link.did, origin, 'apply')).rejects.toThrow()
      expect(await db.get('recover2:' + link.did)).toEqual(link)
      expect(records).toEqual(damaged)
      if (before.has(id)) records.set(id, before.get(id))
      else records.delete(id)
    }
    expect(await db.keys('convert3:', 'convert3;')).toEqual([])
  } finally {
    await db.close()
  }
})

test.each(['cleanup', 'rollback'] as const)(
  'verified unlinked marker resumes lost staging and publication through %s',
  async (end) => {
    const { db, call, records, link, key } = markerOnly(end === 'cleanup')
    const { did } = link
    const hint = 'recover2:' + did
    const before = structuredClone(records)
    const lost: Call = async (...args) => {
      const result = await call(...args)
      if (args[0] === 'applyWrites') throw Error('lost')
      return result
    }
    const run = (mode: Parameters<typeof recover>[4], remote = call) =>
      recover(db, remote, did, origin, mode)
    try {
      await db.set(keys.at(did), { fixture: true })
      await expect(run('apply')).rejects.toThrow()
      await db.set(hint, link, 86400)
      expect(await run('check')).toBe('ready')
      expect(recoverySucceeded('ready', await run('check'))).toBe(false)
      expect(await db.get(hint)).toEqual(link)
      await expect(run('rollback')).rejects.toThrow()
      await expect(run('apply', lost)).rejects.toThrow('lost')
      expect(await db.get(hint)).toBeUndefined()
      expect(await run('check')).toBe('pending')
      await db.set(hint, { ...link, generation: hash('other') })
      await expect(run('apply')).rejects.toThrow()
      await db.del(hint)
      await expect(convert(db, call, link, 'apply')).rejects.toThrow()
      await expect(run('apply', lost)).rejects.toThrow('lost')
      expect(await run('check')).toBe('pending-verification')
      expect(recoverySucceeded('ready', await run('check'))).toBe(false)
      await expect(run('cleanup')).rejects.toThrow()
      expect(await run('apply')).toBe('verified')
      expect(recoverySucceeded('ready', await run('check'))).toBe(true)
      records.set('chunk-orphan', { $type: collection })
      await expect(run('check')).rejects.toThrow()
      await expect(run(end)).rejects.toThrow()
      records.delete('chunk-orphan')
      if (end === 'rollback') {
        await expect(run(end, lost)).rejects.toThrow('lost')
        await expect(run('apply')).rejects.toThrow()
        expect(await run(end)).toBe('rolled-back')
        expect(records).toEqual(before)
      } else {
        expect(await run(end)).toBe('cleaned')
        expect(records.get(key)).toMatchObject({ format: 3, version: 1 })
        expect(await convert(db, call, link, 'check')).toBe('current')
      }
      expect(await db.get(keys.link(did))).toBeUndefined()
      expect(await db.keys('convert3:', 'convert3;')).toEqual([])
      await expect(run('apply')).rejects.toThrow()
    } finally {
      await db.close()
    }
  },
)

test('marker-only rollback consumes the ticket before a late publish can land', async () => {
  const { db, call, records, key, link } = markerOnly()
  const before = structuredClone(records)
  let delayed: Parameters<Call> | undefined
  const timeout: Call = async (...args) => {
    if (
      args[0] === 'applyWrites' &&
      (args[1].writes as { rkey: string }[]).some((w) => w.rkey === key)
    ) {
      delayed = args
      throw Error('timeout')
    }
    return call(...args)
  }
  try {
    await expect(convert(db, timeout, link, 'apply')).rejects.toThrow('timeout')
    expect(await convert(db, call, link, 'rollback')).toBe('rolled-back')
    await expect(call(...delayed!)).rejects.toThrow('conflict')
    expect(records).toEqual(before)
  } finally {
    await db.close()
  }
})

test('marker-only rollback refuses a changed head and resumes a lost atomic delete', async () => {
  const { db, call, records, key, link } = markerOnly(true)
  const before = structuredClone(records)
  const lost: Call = async (...args) => {
    const result = await call(...args)
    if (args[0] === 'applyWrites') throw Error('lost')
    return result
  }
  try {
    expect(await convert(db, call, link, 'apply')).toBe('converted')
    const target = records.get(key)
    records.set(key, { ...target, version: 2 })
    await expect(convert(db, call, link, 'rollback')).rejects.toThrow()
    await expect(convert(db, call, link, 'cleanup')).rejects.toThrow()
    records.set(key, target)
    await expect(convert(db, lost, link, 'rollback')).rejects.toThrow('lost')
    expect(await phase(db)).toBe('rolling-back')
    expect(records).toEqual(before)
    await expect(convert(db, call, link, 'apply')).rejects.toThrow()
    expect(await convert(db, call, link, 'rollback')).toBe('rolled-back')
    expect(await convert(db, call, link, 'check')).toBe('ready')
  } finally {
    await db.close()
  }
})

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
  expect(records.get(key + '-1')).toMatchObject({ version: 1 })
  expect(records.get(key + '-10')).toMatchObject({ version: 10 })
  expect(records.get(`guard-${hash(link.kid)}-${records.get(key).prefix}`)).toMatchObject({
    version: 10,
  })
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
  const guard = `guard-${hash(link.kid)}-${target.prefix}`
  records.set(key, { ...target, version: 11 })
  records.set(guard, { $type: collection, version: 11 })
  records.set(key + '-11', { $type: collection, version: 11 })
  await expect(convert(db, call, link, 'cleanup')).rejects.toThrow()
  await expect(convert(db, call, link, 'rollback')).rejects.toThrow()
  expect(original.every((id) => records.has(id))).toBe(true)
  records.delete(key + '-11')
  records.set(guard, { $type: collection, version: 10 })
  records.set(key, target)
  const lost: Call = async (...args) => {
    const result = await call(...args)
    if (args[0] === 'applyWrites' && chunks().length === original.length) throw Error('lost')
    return result
  }
  await expect(convert(db, lost, link, 'rollback')).rejects.toThrow('lost')
  expect(await convert(db, call, link, 'rollback')).toBe('rolled-back')
  expect(chunks()).toEqual(original)
  expect(records.has(guard)).toBe(false)
  expect(records.get(key + '-11')).toMatchObject({ version: 11 })
  expect(records.get(key)).toMatchObject({ format: 2, version: 11, manifest: old.manifest })
  expect(await convert(db, call, link, 'check')).toBe('ready')
  await db.close()
})

test('reports staging capacity before writes and recovers after quota denial', async () => {
  const { db, call, records, key, link } = fixture()
  let report: Record<string, number> = {}
  await convert(db, call, link, 'check', (metrics) => {
    report = metrics
  })
  expect(report.records).toBe(records.size)
  expect(report.stagedChunks).toBeGreaterThan(14)
  expect(report.writeBatches).toBe(Math.ceil(report.stagedChunks / 14) + 1)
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

async function phase(db: Store) {
  const journals = await db.keys('convert3:', 'convert3;')
  expect(journals).toHaveLength(1)
  return (await db.get(journals[0])).phase
}

test('quota after a partial upload permits delete-only rollback and a lost delete retry', async () => {
  const { db, call, link, records } = fixture()
  const before = structuredClone(records)
  let batches = 0
  const full: Call = async (...args) => {
    if (args[0] === 'applyWrites' && ++batches > 1) throw Error('quota')
    return call(...args)
  }
  const deletions: Call = async (...args) => {
    if (args[0] === 'applyWrites') {
      for (const w of args[1].writes as { $type: string; rkey: string }[]) {
        expect(w.$type).toMatch(/#delete$/)
        expect(before.has(w.rkey)).toBe(false)
      }
      await call(...args)
      throw Error('lost')
    }
    return call(...args)
  }
  try {
    await expect(convert(db, full, link, 'apply')).rejects.toThrow('quota')
    expect(await phase(db)).toBe('staging')
    expect(records.size).toBeGreaterThan(before.size)
    await expect(convert(db, deletions, link, 'rollback')).rejects.toThrow('lost')
    expect(await phase(db)).toBe('discarding')
    await expect(convert(db, call, link, 'apply')).rejects.toThrow()
    expect(await convert(db, deletions, link, 'rollback')).toBe('rolled-back')
    expect(records).toEqual(before)
  } finally {
    await db.close()
  }
})

test('ambiguous publication is fenced even at quota before retiring staged data', async () => {
  const { db, call, link, records, key } = fixture()
  const before = structuredClone(records)
  let delayed: Parameters<Call> | undefined
  let lost = false
  const timeout: Call = async (...args) => {
    if (
      args[0] === 'applyWrites' &&
      (args[1].writes as { rkey: string }[]).some((w) => w.rkey === key)
    ) {
      expect(await phase(db)).toBe('publish-intent')
      delayed = args
      throw Error('timeout')
    }
    return call(...args)
  }
  const full: Call = async (...args) => {
    if (args[0] !== 'applyWrites') return call(...args)
    const bytes = () => Buffer.byteLength(JSON.stringify([...records]))
    const size = bytes()
    const result = await call(...args)
    expect(bytes()).toBeLessThan(size)
    if (!lost) {
      lost = true
      throw Error('lost')
    }
    return result
  }
  try {
    await expect(convert(db, timeout, link, 'apply')).rejects.toThrow('timeout')
    const staged = [...records.keys()].filter((id) => !before.has(id))
    expect(records.get(key)).toEqual(before.get(key))
    await expect(convert(db, full, link, 'rollback')).rejects.toThrow('lost')
    expect(await phase(db)).toBe('rolling-back')
    await expect(call(...delayed!)).rejects.toThrow('conflict')
    expect(await convert(db, full, link, 'rollback')).toBe('rolled-back')
    expect(records.get(key)).toEqual({ ...before.get(key), version: 10 })
    expect(records.get(key + '-10')).toMatchObject({ version: 10 })
    expect(staged.every((id) => !records.has(id))).toBe(true)
    expect(await convert(db, call, link, 'check')).toBe('ready')
    // Even reusing this numeric slot cannot resurrect a consumed ticket.
    records.delete(key + '-10')
    records.set(key, before.get(key))
    await expect(call(...delayed!)).rejects.toThrow('conflict')
    expect(records).toEqual(before)
  } finally {
    await db.close()
  }
})

test('cleanup is durable before the first delete and never permits rollback after interruption', async () => {
  const { db, call, link, records, key } = fixture()
  const source = [...records.keys()].filter((id) => id.startsWith('chunk-'))
  const denied: Call = async (...args) => {
    if (args[0] === 'applyWrites') {
      expect(await phase(db)).toBe('cleaning')
      throw Error('denied')
    }
    return call(...args)
  }
  try {
    await convert(db, call, link, 'apply')
    expect(await phase(db)).toBe('verified')
    await expect(convert(db, denied, link, 'cleanup')).rejects.toThrow('denied')
    expect(source.every((id) => records.has(id))).toBe(true)
    await expect(convert(db, call, link, 'rollback')).rejects.toThrow()
    expect(records.get(key).format).toBe(3)
    expect(await convert(db, call, link, 'check')).toBe('pending')
    expect(await convert(db, call, link, 'cleanup')).toBe('cleaned')
    expect(await db.keys('convert3:', 'convert3;')).toEqual([])
  } finally {
    await db.close()
  }
})
