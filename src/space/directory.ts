import * as v from 'valibot'
import { check, jsonObject } from '../core/validation.ts'
import { Chunks } from './chunks.ts'
import { compare, compareId, validKey, validatePage, type Key, type Page } from './pages.ts'
import { maxPayloadBytes, recordId, timestamp } from './snapshot.ts'
import { Tree, type ChunkIO, type Root, type Stats } from './tree.ts'

// The id itself supplies the second component of the time key. Moving page
// boundaries never requires changing the directory entries of adjacent rows.
export type Descriptor = Stats & {
  modified: number
  ids: Root<string, number>
  pages: Root<Key, Page>
  expiry: Root<Key, number>
}

const inlineBytes = 1500

function validateId(id: string, modified: number) {
  check(v.is(recordId, id) && v.is(timestamp, modified), 503)
}

function validateExpiry(k: Key, bytes: number) {
  check(validKey(k) && Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= maxPayloadBytes, 503)
}

export function directory(io: ChunkIO, d: Descriptor) {
  return {
    ids: new Tree(io, d.ids, compareId, () => ({ count: 1, bytes: 0 }), validateId, inlineBytes),
    pages: new Tree(io, d.pages, compare, (page) => page, validatePage, inlineBytes),
    expiry: new Tree(
      io,
      d.expiry,
      compare,
      (bytes) => ({ count: 1, bytes }),
      validateExpiry,
      inlineBytes,
    ),
  }
}

// Tree construction checks references and inline rows without reading chunks.
export const validationIO = new Chunks(async () => null)

export function checkName(name: string) {
  check(typeof name === 'string' && /^[\w.-]{1,32}$/.test(name), 503)
}

export function validateDescriptor(name: string, d: Descriptor) {
  checkName(name)
  check(v.is(jsonObject, d) && Object.keys(d).length === 6 && v.is(timestamp, d.modified), 503)
  check(
    Number.isSafeInteger(d.count) && d.count >= 0 && Number.isSafeInteger(d.bytes) && d.bytes >= 0,
    503,
  )
  const { ids, pages, expiry } = directory(validationIO, d)
  if (ids.inline)
    check(
      ids.inline.count === d.count && ids.inline.rows.every(([, time]) => time <= d.modified),
      503,
    )
  if (pages.inline) {
    const { rows, count, bytes } = pages.inline
    check(count === d.count && bytes === d.bytes, 503)
    for (const [i, [last, page]] of rows.entries())
      check(last[0] <= d.modified && (!i || compare(rows[i - 1][0], page.first) < 0), 503)
  }
  if (expiry.inline) {
    const { count, bytes } = expiry.inline
    check(count <= d.count && bytes <= d.bytes && (count < d.count || bytes === d.bytes), 503)
  }
}
