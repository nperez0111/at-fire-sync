import {
  collectionEditable,
  historyPageSize,
  inspectorCollection,
} from '../../shared/collections.ts'
import { check, json, jsonObject, parse } from '../core/validation.ts'
import type { RequestContext } from '../http/context.ts'
import { info, list, write } from '../sync/operations.ts'
import { index } from '../sync/records.ts'
import { resource } from '../sync/resource.ts'
import { browserRecords } from './browser-records.ts'

// Only the browser can authenticate and validate the contents. Reject accidental
// cleartext, malformed envelopes and attempts to change outer record metadata.
function envelope(payload: string) {
  const fields = parse(jsonObject, parse(json, payload))
  const { IV, ciphertext, hmac } = fields
  check(Object.keys(fields).length === 3)
  check(typeof IV === 'string' && typeof ciphertext === 'string' && ciphertext)
  check(typeof hmac === 'string' && /^[a-f0-9]{64}$/.test(hmac))
  const iv = Buffer.from(IV, 'base64')
  const bytes = Buffer.from(ciphertext, 'base64')
  check(iv.length === 16 && iv.toString('base64') === IV && iv.some(Boolean))
  check(bytes.length % 16 === 0 && bytes.toString('base64') === ciphertext)
}

export function inspectorRecords(c: RequestContext, storage = false) {
  const collection = c.req.headers['x-inspector-collection']
  check(typeof collection === 'string' && inspectorCollection(collection), 403)
  const name = storage ? c.url.pathname.split('/').at(-1) : undefined
  const editing = c.req.method === 'POST'
  if (editing) check(collectionEditable(collection), 403)
  return collectionRecords(c, collection, name)
}

export function deviceUpdate(c: RequestContext) {
  check(c.req.method === 'POST' && c.req.headers['x-inspector-collection'] === 'clients', 403)
  return collectionRecords(c, 'clients', 'clients')
}

export function passwordUpdate(c: RequestContext) {
  check(c.req.method === 'POST' && c.req.headers['x-inspector-collection'] === 'passwords', 403)
  return collectionRecords(c, 'passwords', 'passwords')
}

function collectionRecords(c: RequestContext, collection: string, name?: string) {
  const editing = c.req.method === 'POST'
  const storage = name !== undefined
  return browserRecords(
    c,
    collection,
    name,
    (target) => {
      if (editing) {
        const input = target.request?.input
        check(input && input.records.length === 1 && !Object.keys(input.failed).length)
        const [row] = input.records
        check(row.payload && Object.keys(row).length === 2)
        envelope(row.payload)
      } else if (storage) {
        check(c.url.searchParams.has('revision') && target.query?.sort === 'newest')
        if (target.ids)
          check(name === 'crypto' && target.ids.length === 1 && target.ids[0] === 'keys')
        else
          check(
            name === collection &&
              target.query.limit <= (collection === 'history' ? historyPageSize : 25),
          )
      }
    },
    async (store, target) => {
      const current = resource(c, store, target)
      if (!current) return
      if (!storage) {
        if (collection === 'history')
          c.res.setHeader('X-History-Count', String(store.summary.collections.history?.count ?? 0))
        return info(current)
      }
      if (!editing) return list(current)
      const [id] = target.selection.ids!
      // A payload-only edit retains the original absolute expiry and sort index.
      check(current.col.items[index(id)], 412)
      return write(current)
    },
  )
}
