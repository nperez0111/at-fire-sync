import { check } from '../core/validation.ts'
import type { Call } from './remote.ts'
import { collection, personal, ref } from './personal.ts'

// Inventory before mutating: cursors need not survive deletes. Keep the generation
// marker until the final transaction, so an interrupted reset isn't a new Space.
export async function planReset(call: Call, did: string) {
  await personal(call, did)
  const repo = { space: ref(did), repo: did }
  const records = new Map<string, string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await call('listRecords', {
      ...repo,
      collection,
      limit: 1000,
      excludeValues: true,
      ...(cursor ? { cursor } : {}),
    })
    check(Array.isArray(page?.records) && page.records.length <= 1000, 503)
    for (const row of page.records) {
      check(
        row?.collection === collection &&
          typeof row.rkey === 'string' &&
          /^[a-zA-Z0-9._~:-]{1,512}$/.test(row.rkey) &&
          !['.', '..'].includes(row.rkey) &&
          typeof row.cid === 'string' &&
          row.cid &&
          !records.has(row.rkey),
        503,
      )
      check(records.size < 100_000 && row.cid.length <= 256, 503)
      records.set(row.rkey, row.cid)
    }
    cursor = page.cursor
    if (cursor === undefined) break
    check(typeof cursor === 'string' && cursor && !cursors.has(cursor) && cursors.size < 1000, 503)
    cursors.add(cursor)
  } while (cursor)

  async function erase() {
    const keys = [...records.keys()].filter((key) => key !== 'generation')
    if (records.has('generation')) keys.push('generation')
    for (let i = 0; i < keys.length; i += 200) {
      const writes = keys.slice(i, i + 200).map((rkey) => ({
        $type: 'com.atproto.space.applyWrites#delete',
        collection,
        rkey,
      }))
      await call('applyWrites', { ...repo, writes })
    }
    const page = await call('listRecords', { ...repo, collection, limit: 1, excludeValues: true })
    check(Array.isArray(page?.records) && !page.records.length && page.cursor === undefined, 503)
  }
  return { records, erase }
}
