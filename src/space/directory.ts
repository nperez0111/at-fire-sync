import * as v from 'valibot'
import { check, jsonObject } from '../core/validation.ts'
import { checkRef } from './chunks.ts'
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

function inline<K, V>(
  root: Root<K, V>,
  order: (a: K, b: K) => number,
  validate: (k: K, v: V) => void,
) {
  check(v.is(jsonObject, root), 503)
  if ('ref' in root) {
    checkRef(root.ref)
    check(
      Object.keys(root).length === 2 &&
        Number.isInteger(root.height) &&
        root.height >= 1 &&
        root.height <= 32,
      503,
    )
    return
  }
  check(Object.keys(root).length === 1 && Array.isArray(root.inline), 503)
  check(Buffer.byteLength(JSON.stringify(root.inline)) <= inlineBytes, 503)
  for (const [i, pair] of root.inline.entries()) {
    check(Array.isArray(pair) && pair.length === 2, 503)
    validate(pair[0], pair[1])
    if (i) check(order(root.inline[i - 1][0], pair[0]) < 0, 503)
  }
  return root.inline
}

export function validateDescriptor(name: string, d: Descriptor) {
  check(typeof name === 'string' && /^[\w.-]{1,32}$/.test(name), 503)
  check(v.is(jsonObject, d) && Object.keys(d).length === 6 && v.is(timestamp, d.modified), 503)
  check(
    Number.isSafeInteger(d.count) && d.count >= 0 && Number.isSafeInteger(d.bytes) && d.bytes >= 0,
    503,
  )
  const ids = inline(d.ids, compareId, validateId)
  const pages = inline(d.pages, compare, validatePage)
  const expiry = inline(d.expiry, compare, validateExpiry)
  if (ids) check(ids.length === d.count && ids.every(([, time]) => time <= d.modified), 503)
  if (pages) {
    let count = 0,
      bytes = 0
    for (const [i, [last, page]] of pages.entries()) {
      check(last[0] <= d.modified && (!i || compare(pages[i - 1][0], page.first) < 0), 503)
      count += page.count
      bytes += page.bytes
    }
    check(count === d.count && bytes === d.bytes, 503)
  }
  if (expiry) {
    const bytes = expiry.reduce((total, [, size]) => total + size, 0)
    check(
      expiry.length <= d.count &&
        bytes <= d.bytes &&
        (expiry.length < d.count || bytes === d.bytes),
      503,
    )
  }
}
