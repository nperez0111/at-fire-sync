import * as v from 'valibot'
import { check, parse } from '../core/validation.ts'
import type { Call } from './remote.ts'
import { collection, personal, ref } from './personal.ts'

const record = v.object({
  collection: v.literal(collection),
  rkey: v.pipe(
    v.string(),
    v.regex(/^[a-zA-Z0-9._~:-]{1,512}$/),
    v.check((key) => key !== '.' && key !== '..'),
  ),
  cid: v.pipe(v.string(), v.nonEmpty(), v.maxLength(256)),
})
const inventory = v.object({
  records: v.pipe(v.array(record), v.maxLength(1000)),
  cursor: v.optional(v.pipe(v.string(), v.nonEmpty())),
})

// Inventory before mutating: cursors need not survive deletes. Keep the generation
// marker until the final transaction, so an interrupted reset isn't a new Space.
export async function planReset(call: Call, did: string) {
  await personal(call, did)
  const repo = { space: ref(did), repo: did }
  const records = new Map<string, string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  do {
    const result = await call('listRecords', {
      ...repo,
      collection,
      limit: 1000,
      excludeValues: true,
      ...(cursor ? { cursor } : {}),
    })
    const page = parse(inventory, result, 503)
    for (const row of page.records) {
      check(!records.has(row.rkey), 503)
      check(records.size < 100_000, 503)
      records.set(row.rkey, row.cid)
    }
    cursor = page.cursor
    if (cursor === undefined) break
    check(!cursors.has(cursor) && cursors.size < 1000, 503)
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
