import { hash } from '../core/crypto.ts'
import { check } from '../core/validation.ts'
import type { Collection, Item } from './snapshot.ts'
import { chunkBytes, type Page } from './pages.ts'

// Two bytes per ID, concatenated in page order. A collision can only bring
// in an extra page; the records themselves determine identity. Keep these
// fingerprints outside the head so metadata reads cost nothing per row.
export function directorySize(pages: Page[]) {
  return pages.length > 4 ? pages.reduce((n, page) => n + 2 * page.count, 0) : 0
}

function fingerprint(id: string) {
  return Buffer.from(hash(id), 'base64url').readUInt16BE()
}

export function fingerprints(rows: Item[]) {
  const buffer = Buffer.alloc(rows.length * 2)
  rows.forEach(({ id }, i) => buffer.writeUInt16BE(fingerprint(id), 2 * i))
  return buffer
}

// Moving one row to newest shifts every following fingerprint. Record a
// bounded list of move-to-end positions rather than rewriting the directory.
// The next insert, delete or larger change folds them into a new directory.
export const maxMoves = 32

export function moveToEnd(data: Buffer, position: number) {
  const offset = position * 2
  const value = data.readUInt16BE(offset)
  data.copyWithin(offset, offset + 2)
  data.writeUInt16BE(value, data.length - 2)
}

export function reuseDirectory(
  old: { pages: Page[]; directory?: string[]; moves?: number[] },
  directory: Map<Page, Buffer>,
  next: Buffer,
) {
  if (!old.directory?.length || directorySize(old.pages) !== next.length) return
  const current = Buffer.concat(old.pages.map((page) => directory.get(page)!))
  const { moves, directory: refs } = old
  if (current.equals(next)) return { directory: refs, moves }
  if (moves?.length === maxMoves) return
  let offset = 0
  while (current.readUInt16BE(offset) === next.readUInt16BE(offset)) offset += 2
  moveToEnd(current, offset / 2)
  if (current.equals(next)) return { directory: refs, moves: [...(moves ?? []), offset / 2] }
}

// A reasonably full tail can stay immutable. Subsequent inserts share a
// fresh append page instead of immediately rewriting tens of kilobytes.
function appendable(page: Page) {
  return page.length < (chunkBytes * 2) / 3
}

export function lookup(
  pages: Page[],
  ids: string[],
  directory: Map<Page, Buffer>,
  append: boolean,
) {
  const wanted = new Set(ids.map(fingerprint))
  return pages.filter((page, i) => {
    // Include the append page for inserts and records moving to a new time.
    if (append && i === pages.length - 1 && appendable(page)) return true
    const data = directory.get(page)!
    for (let offset = 0; offset < data.length; offset += 2)
      if (wanted.has(data.readUInt16BE(offset))) return true
    return false
  })
}

export type Loaded = Map<Page, Map<string, number>>

// Leave unselected pages intact. Existing rows can stay in their original
// position (TTL updates), move to the newest timestamp, or disappear.
export function partition(
  pages: Page[],
  loaded: Loaded,
  items: Collection['items'],
  ids: string[],
  previous: number,
  deleteOnly = false,
) {
  const groups = new Map<Page, Collection['items']>()
  const original = new Map<string, Page>()
  for (const [page, rows] of loaded) {
    groups.set(page, {})
    for (const id of rows.keys()) original.set(id, page)
  }
  const tail = pages[pages.length - 1]
  const extra: Collection['items'] = {}
  const allowed = new Set(ids)
  for (const [key, row] of Object.entries(items)) {
    const page = original.get(row.id)
    if (page && loaded.get(page)!.get(row.id) === row.modified) {
      groups.get(page)![key] = row
    } else {
      check(!deleteOnly && allowed.has(row.id) && row.modified > previous, 503)
      const target = appendable(tail) ? groups.get(tail)! : extra
      target[key] = row
    }
  }
  return { groups, extra }
}
