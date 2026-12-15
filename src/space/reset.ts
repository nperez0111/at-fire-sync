import * as v from 'valibot'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { random } from '../core/crypto.ts'
import { check, Failure, parse } from '../core/validation.ts'
import { marker } from './generation.ts'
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

type Repo = { space: string; repo: string }

// An anonymous temporary SQLite database spills to disk. Only opaque keys,
// CIDs and cursors go into it, never record contents. No cursor crosses a write.
async function inventoryOf(call: Call, repo: Repo, db: DatabaseSync) {
  db.exec(`CREATE TABLE records(k TEXT PRIMARY KEY, cid TEXT) WITHOUT ROWID;
           CREATE TABLE cursors(k TEXT PRIMARY KEY) WITHOUT ROWID; BEGIN`)
  const add = db.prepare('INSERT OR IGNORE INTO records VALUES (?, ?)')
  const seen = db.prepare('INSERT OR IGNORE INTO cursors VALUES (?)')
  let size = 0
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
      check(add.run(row.rkey, row.cid).changes === 1, 503)
      size++
    }
    cursor = page.cursor
    if (cursor === undefined) break
    check(seen.run(cursor).changes === 1, 503)
  } while (cursor)
  db.exec('COMMIT')
  const digest = createHash('sha256')
  const ordered = db.prepare('SELECT k, cid FROM records ORDER BY k')
  for (const { k, cid } of ordered.iterate()) digest.update(JSON.stringify([k, cid]))
  const lookup = db.prepare('SELECT cid FROM records WHERE k = ?')
  const get = (key: string) => lookup.get(key)?.cid as string | undefined
  return {
    size,
    get,
    has: (key: string) => get(key) !== undefined,
    revision: digest.digest('base64url'),
  }
}

const remove = (rkey: string) => ({
  $type: 'com.atproto.space.applyWrites#delete',
  collection,
  rkey,
})
type Binding = { generation: string; owner: string }

// Neither a legacy numbered guard nor a bare marker is a single-use key.
// A delayed delete could otherwise consume a replacement generation.
export class OfflineEraseRequired extends Failure {
  constructor() {
    super(409)
  }
}

export async function planReset(call: Call, did: string) {
  await personal(call, did)
  const repo = { space: ref(did), repo: did }
  const db = new DatabaseSync('')
  let closed = false
  function close() {
    if (!closed) db.close()
    closed = true
  }
  const records = await inventoryOf(call, repo, db).catch((error) => {
    close()
    throw error
  })

  async function get(rkey: string, listing = records) {
    const result = await call('getRecord', { ...repo, collection, rkey }, 'RecordNotFound')
    check(
      listing.has(rkey) &&
        result?.value &&
        (result.cid === undefined || result.cid === listing.get(rkey)),
      409,
    )
    return result.value
  }

  // Keep the inventory usable by the offline format-2 converter. Only an
  // actual reset needs a live random guard or a matching interrupted reset.
  async function fence(expected?: Binding) {
    if (!records.size) return
    const generation = parse(marker, await get('generation'), 503)
    if (
      !generation.prefix &&
      !db.prepare("SELECT 1 FROM records WHERE k GLOB 'guard-*' OR k GLOB 'reset-*' LIMIT 1").get()
    ) {
      const first = db
        .prepare("SELECT k FROM records WHERE k GLOB 'head-*' ORDER BY k LIMIT 1")
        .get()
      if (
        !first ||
        (typeof first.k === 'string' &&
          /^head-[\w-]{43}$/.test(first.k) &&
          (await get(first.k)).format === 2)
      )
        throw new OfflineEraseRequired()
    }
    const sentinel = String(
      db.prepare("SELECT k FROM records WHERE k GLOB 'head-*-1' AND length(k)=50 LIMIT 1").get()?.k,
    )
    check(/^head-[\w-]{43}-1$/.test(sentinel), 409)
    const owner = sentinel.slice(5, -2)
    const binding = { generation: generation.digest, owner }
    check(!expected || (expected.generation === generation.digest && expected.owner === owner), 409)
    const head = `head-${owner}`
    let guard: string
    if (generation.prefix) {
      guard = `reset-${owner}-${generation.prefix}`
      const token = await get(guard)
      check(
        token.digest === generation.digest &&
          token.prefix === generation.prefix &&
          !records.has(head),
        409,
      )
    } else {
      const value = await get(head)
      check(
        value.format === 3 &&
          typeof value.prefix === 'string' &&
          /^[a-f0-9]{64}$/.test(value.prefix),
        409,
      )
      guard = `guard-${owner}-${value.prefix}`
      const token = await get(guard)
      check(
        Number.isSafeInteger(value.version) && value.version > 0 && token.version === value.version,
        409,
      )
    }
    // Older conversions may also leave numbered guards for this same head.
    for (const { k } of db
      .prepare(`SELECT k FROM records WHERE
      k GLOB 'head-*' OR k GLOB 'guard-*' OR k GLOB 'reset-*'`)
      .iterate()) {
      if (k === head || k === guard) continue
      check(
        typeof k === 'string' &&
          k.startsWith(head + '-') &&
          /^[1-9]\d*$/.test(k.slice(head.length + 1)),
        409,
      )
    }
    return { binding, head, guard, sentinel }
  }

  async function erase(expected?: Binding) {
    try {
      const state = await fence(expected)
      if (state) {
        const { binding, sentinel, head } = state
        let guard = state.guard
        let pending = records.has(head) ? [head] : []
        // Each transaction consumes a unique key, including every continuation.
        // A delayed request can never delete a re-created head or generation.
        async function flush() {
          const prefix = random()
          const next = `reset-${binding.owner}-${prefix}`
          const value = { $type: collection, version: 1, digest: binding.generation, prefix }
          const writes = [
            remove(guard),
            ...pending.map(remove),
            { $type: 'com.atproto.space.applyWrites#create', collection, rkey: next, value },
            {
              $type: 'com.atproto.space.applyWrites#update',
              collection,
              rkey: 'generation',
              value,
            },
          ]
          await call('applyWrites', { ...repo, writes })
          guard = next
          pending = []
        }
        for (const { k } of db.prepare('SELECT k FROM records ORDER BY k').iterate()) {
          if (k === 'generation' || k === sentinel || k === state.guard || k === head) continue
          if (pending.length === 197) await flush()
          pending.push(String(k))
        }
        if (pending.length) await flush()
        // A concurrent staging upload may have landed just before we consumed
        // the live guard. Never orphan it by dropping the marker, or erase
        // anything that wasn't confirmed. A fresh confirmation can resume.
        db.exec('DROP TABLE records; DROP TABLE cursors')
        const remaining = await inventoryOf(call, repo, db)
        const final = [guard, sentinel, 'generation']
        check(remaining.size === final.length && final.every(remaining.has), 409)
        const generation = parse(marker, await get('generation', remaining), 503)
        check(
          generation.digest === binding.generation &&
            guard === `reset-${binding.owner}-${generation.prefix}`,
          409,
        )
        const writes = final.map(remove)
        await call('applyWrites', { ...repo, writes })
      }
      const page = await call('listRecords', { ...repo, collection, limit: 1, excludeValues: true })
      check(Array.isArray(page?.records) && !page.records.length && page.cursor === undefined, 503)
    } finally {
      close()
    }
  }
  function* chunks(owner: string) {
    const prefix = `chunk-${owner}-`
    for (const { k } of db.prepare("SELECT k FROM records WHERE k GLOB 'chunk-*'").iterate()) {
      if (
        typeof k === 'string' &&
        k.startsWith(prefix) &&
        /^[\w-]{43}-[\w-]{22}$/.test(k.slice(prefix.length))
      )
        yield k.slice(prefix.length)
    }
  }
  return { records, revision: records.revision, fence, erase, close, chunks }
}
