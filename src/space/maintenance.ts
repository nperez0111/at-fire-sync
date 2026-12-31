import { hash } from '../core/crypto.ts'
import { check } from '../core/validation.ts'
import { requireGeneration } from './generation.ts'
import { verifySnapshot } from './manifest.ts'
import { collection, ref } from './personal.ts'
import { publish } from './publication.ts'
import { readSnapshot } from './publish.ts'
import type { Call } from './remote.ts'
import { planReset } from './reset.ts'

// Run under the account lock, outside the request path. Reconstruct the
// inventory each time so crashes need no local queue or recovery checkpoint.
export async function maintainSpace(
  call: Call,
  { did, kid, generation }: { did: string; kid: string; generation: string },
  apply = false,
) {
  const owner = hash(kid)
  const key = `head-${owner}`
  const prefix = `chunk-${owner}-`
  const repo = { space: ref(did), repo: did, collection }
  const get = async (rkey: string, signal?: AbortSignal) =>
    (await call('getRecord', { ...repo, rkey }, 'RecordNotFound', signal))?.value ?? null
  const { head, time, view, chunks } = await readSnapshot(
    get,
    key,
    undefined,
    requireGeneration(call, did, generation),
    { info: 'collections' },
  )
  const inventory = await planReset(call, did)
  try {
    const fence = await inventory.fence({ owner, generation })
    check(fence?.guard === `guard-${owner}-${head.prefix}`, 409)
    const { state, refs } = await verifySnapshot(head, async (id) => {
      check(inventory.records.has(prefix + id), 409)
      return get(prefix + id)
    })
    for (const id of inventory.chunks(owner)) if (!refs.has(id)) chunks.retire(id)
    const orphans = chunks.retired.size
    const expired = new Map<string, Map<string, null>>()
    let rows = 0
    for (const [name, col] of Object.entries(state.collections)) {
      const removals = new Map<string, null>()
      for (const row of Object.values(col.items))
        if (row.expires !== undefined && row.expires <= time) removals.set(row.id, null)
      if (removals.size) expired.set(name.slice(1), removals)
      rows += removals.size
    }
    const report = { orphans, expired: rows, published: false, incomplete: false }
    if (!apply || !(orphans || rows)) return report
    const updated = await view.prune(expired)
    await requireGeneration(call, did, generation)
    // Even an orphan-only pass must consume the old guard. A staged upload
    // can still become live until its writer loses that race. Later batches
    // may only delete private keys from this pre-rotation inventory.
    const { cleanup } = await publish(call, did, key, get, head, updated, chunks)
    return { ...report, published: true, incomplete: cleanup.incomplete }
  } finally {
    inventory.close()
  }
}
