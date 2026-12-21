import assert from 'node:assert/strict'
import { hash } from '../../../src/core/crypto.ts'
import { Failure } from '../../../src/core/validation.ts'
import type { Call } from '../../../src/space/remote.ts'
import type { Collection, Snapshot } from '../../../src/space/snapshot.ts'
import { publication } from '../../support/space.ts'

// Model provider state across installations, including an existing but empty Space.
export function provider(did: string, existing?: Map<string, { value: any }>) {
  let exists = !!existing
  const records = existing ?? new Map<string, { value: any }>()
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
    assert.ok(JSON.stringify(args).length < 1_000_000)
    for (const w of args.writes)
      if (w.$type.endsWith('#create') === records.has(w.rkey)) throw new Failure(503)
    for (const w of args.writes)
      if (w.value) records.set(w.rkey, { value: w.value })
      else records.delete(w.rkey)
  }
  return { records, call }
}

export function historyCollection(count: number): Collection {
  const items: Collection['items'] = {}
  for (let i = 0; i < count; i++) {
    const id = String(i)
    items[':' + id] = { id, modified: i + 1, payload: hash(id).repeat(100) }
  }
  return { modified: count, items }
}

// Commit through the writer so the next load sees a warm cache and the real guard.
export async function published(state: Snapshot) {
  const client = publication()
  const first = await client.load()
  Object.assign(first.state, state)
  await first.commit()
  return { ...client, first }
}
