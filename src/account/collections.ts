import { collectionEditable, inspectorCollection } from '../../shared/collections.ts'
import { check } from '../core/validation.ts'
import type { RequestContext } from '../http/context.ts'
import { browserRecords } from './browser-records.ts'

export function bookmarkRecords(c: RequestContext, name?: 'bookmarks' | 'spaces' | 'crypto') {
  const scope = c.req.headers['x-bookmark-library']
  check(scope === '1' || scope === 'zen', 403)
  return browserRecords(c, name, {
    mode: 'library',
    collection: scope === 'zen' ? 'spaces' : 'bookmarks',
  })
}

export function inspectorRecords(c: RequestContext, storage = false) {
  const collection = c.req.headers['x-inspector-collection']
  check(typeof collection === 'string' && inspectorCollection(collection), 403)
  const name = storage ? c.url.pathname.split('/').at(-1) : undefined
  if (c.req.method === 'POST') check(collectionEditable(collection), 403)
  return browserRecords(c, name, { mode: 'single', collection })
}

// Only the dedicated route can select a protected collection for editing.
export function protectedUpdate(c: RequestContext, collection: 'clients' | 'passwords') {
  check(c.req.method === 'POST' && c.req.headers['x-inspector-collection'] === collection, 403)
  return browserRecords(c, collection, { mode: 'single', collection })
}
