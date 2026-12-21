import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash } from '../../../src/core/crypto.ts'
import { open } from '../../../src/space/publish.ts'
import { personal } from '../../../src/space/personal.ts'
import { marker } from '../../support/generation.ts'
import { space } from '../../support/space.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'

test('policy, generation and head reads overlap, but invalid policy blocks all dependent reads', async () => {
  const calls: string[] = []
  let deny!: () => void
  const policy = new Promise<null>((resolve) => {
    deny = () => resolve(null)
  })
  const pending = open(
    async (op, args) => {
      calls.push(op === 'getSpace' ? op : String(args.rkey))
      return op === 'getSpace' ? policy : args.rkey === 'generation' ? marker(did, kid) : null
    },
    did,
    kid,
    marker(did, kid).value.digest,
  )
  const initial = [...calls]
  deny()
  await assert.rejects(pending, { status: 403 })
  assert.deepEqual(new Set(initial), new Set(['getSpace', 'generation', 'head-' + hash(kid)]))
  assert.equal(calls.length, 3)
})

test('Space reload, large snapshots, competing commits, generation isolation and policy', async () => {
  const { call } = space(did, kid)
  const digest = marker(did, kid).value.digest
  const a = await open(call, did, kid, digest),
    b = await open(call, did, kid, digest)
  a.state.modified = 1
  const payload = 'x'.repeat(200000)
  const items = Object.fromEntries(
    ['a', 'b', 'c', 'd', 'e'].map((id) => [':' + id, { id, payload, modified: 1 }]),
  )
  a.state.collections[':tabs'] = { modified: 1, items }
  await a.commit()
  await assert.rejects(b.commit(), { status: 503 })
  assert.deepEqual((await open(call, did, kid, digest)).state, a.state)
  await assert.rejects(open(call, did, 'different', digest))
  await assert.rejects(
    personal(async (_, args) => ({ ...args, policy: { $type: 'members' } }), did),
    { status: 403 },
  )
})
