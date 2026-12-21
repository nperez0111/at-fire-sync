import assert from 'node:assert/strict'
import { test } from 'vitest'
import { rehearse } from '../scripts/check-provider.ts'
import { ref } from '../src/space/personal.ts'
import { space } from './support/space.ts'

async function probe(mode: 'strict' | 'partial' | 'missing-delete' | 'occupied') {
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const { call, records } = space(did, 'probe')
  if (mode !== 'occupied') records.clear()
  await rehearse(
    did,
    (op, args) =>
      op === 'listRecords' ? Promise.resolve({ records: [...records.keys()] }) : call(op, args),
    async (writes) => {
      try {
        if (mode === 'partial') {
          for (const w of writes) await call('applyWrites', { space: ref(did), writes: [w] })
        } else {
          const batch = writes.filter(
            (w) => mode !== 'missing-delete' || !w.$type.endsWith('#delete') || records.has(w.rkey),
          )
          await call('applyWrites', { space: ref(did), writes: batch })
        }
        return true
      } catch {
        return false
      }
    },
  )
  assert.equal(records.size, 0)
}

test('provider rehearsal distinguishes atomic conflicts from partial or permissive writes', async () => {
  await probe('strict')
  for (const mode of ['partial', 'missing-delete', 'occupied'] as const)
    await assert.rejects(probe(mode))
})
