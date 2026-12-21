import { fitsEncryptedPayload } from '../../packages/client/crypto.ts'
import { parseInspectorJson } from '../../packages/client/inspector-json.ts'
import { formFormat, historyFormat, tabsFormat } from '../../packages/client/records.ts'
import { commitEncrypted } from '../../packages/client/batch.ts'
import { collectionEditable } from '../../shared/collections.ts'
import { CollectionConflictError, safeCollectionError } from './collections/errors.ts'
import { openCollectionSession, type Row } from './collections/reader.ts'
import { LibraryAccessError, type PreparedUnlock } from './library-unlock.ts'

export { protectedMessage } from './collections/reader.ts'
class InspectorError extends LibraryAccessError {}

function liveRecord(id: string, value: unknown): value is { id: string; [key: string]: unknown } {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'id' in value &&
    value.id === id &&
    (!('deleted' in value) || value.deleted === false)
  )
}

export function editableRecord(row?: Row) {
  return !!row && !row.error && liveRecord(row.id, row.value)
}

export function customCollection(name: string) {
  return !['history', 'tabs', 'forms', 'spaces'].includes(name)
}

export function reviewDraft(collection: string, row: Row, draft: string, original: string) {
  try {
    const value = validateInspectorDraft(collection, row.id, draft)
    const formatted = JSON.stringify(value, null, 2)
    if (formatted === original) return { error: 'Only formatting has changed.' }
    return { value, formatted }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Check the JSON and record fields.' }
  }
}

// Custom field names can themselves contain private data. Only label known fields.
export function changeSummary(row: Row, proposed: Record<string, unknown>, custom: boolean) {
  const previous = row.value as Record<string, unknown>
  const known = new Set(
    custom ? [] : ['title', 'histUri', 'visits', 'tabs', 'clientName', 'name', 'value'],
  )
  const fields = new Set([...Object.keys(previous), ...Object.keys(proposed)])
  let count = 0
  const labels: string[] = []
  for (const key of fields) {
    if (
      Object.hasOwn(previous, key) &&
      Object.hasOwn(proposed, key) &&
      JSON.stringify(previous[key]) === JSON.stringify(proposed[key])
    )
      continue
    count++
    if (known.has(key) && labels.length < 3) labels.push(key)
  }
  if (!count) return 'Only the field order changed.'
  const names = labels.length
    ? `: ${labels.join(', ')}${count > labels.length ? ' and more' : ''}`
    : ''
  return `${count} top-level ${count === 1 ? 'field' : 'fields'} changed${names}.`
}

// Use the typed writers' field checks but encrypt the complete JSON object,
// including engine-specific fields that are absent from their normalized views.
function validateFields(collection: string, value: Record<string, unknown>) {
  if (collection === 'history') {
    const view = historyFormat.decode(value)
    if (view.kind !== 'history') throw new Error()
    historyFormat.merge({ url: value.histUri, title: value.title, visits: view.visits })
  } else if (collection === 'tabs') {
    const view = tabsFormat.decode(value)
    if (view.kind !== 'tabs' || !Array.isArray(value.tabs)) throw new Error()
    // The reader accepts legacy timestamps, but never publish its coercions.
    if (value.tabs.some((tab) => tab.lastUsed === null)) throw new Error()
    tabsFormat.merge(value)
  } else if (collection === 'forms') {
    formFormat.merge(value)
  }
}

export function validateInspectorDraft(collection: string, id: string, text: string) {
  if (!collectionEditable(collection)) throw new InspectorError('This collection is read-only.')
  let value: unknown
  try {
    value = parseInspectorJson(text)
  } catch {
    throw new InspectorError('Check the JSON syntax, duplicate fields and numeric values.')
  }
  if (!liveRecord(id, value))
    throw new InspectorError('Keep the original record ID. Deletion is unavailable.')
  if (!fitsEncryptedPayload(value))
    throw new InspectorError('This record exceeds the 256 KiB encrypted Sync limit.')
  try {
    validateFields(collection, value)
  } catch {
    throw new InspectorError('Check the required fields, URLs and values for this collection.')
  }
  return value
}

export async function openInspector(
  prepared: PreparedUnlock,
  collection: string,
  signal: AbortSignal,
  onUnauthorized?: (message: string) => void,
) {
  const reader = await openCollectionSession(prepared, collection, signal, onUnauthorized)
  let session = reader.session
  let saved = false
  let editable = new Set<string>()
  return {
    async page(offset?: string) {
      try {
        if (saved) {
          session = await reader.reopen()
          offset = undefined
        }
        const page = await session.page(offset)
        signal.throwIfAborted()
        saved = false
        editable = new Set(page.records.filter(editableRecord).map((row) => row.id))
        return page
      } catch (error) {
        signal.throwIfAborted()
        if (saved)
          throw new InspectorError(
            'Record saved, but the collection couldn’t reload. Refresh to see the change.',
          )
        throw error
      }
    },
    async save(id: string, value: unknown): Promise<void> {
      signal.throwIfAborted()
      const { snapshot, keys } = session
      if (!keys || !collectionEditable(collection) || !editable.has(id))
        throw new InspectorError('This record is read-only.')
      try {
        // JSON.stringify otherwise silently replaces nonfinite numbers with null.
        const text = JSON.stringify(value, (_, field: unknown) => {
          if (typeof field === 'number' && !Number.isFinite(field)) throw new Error()
          return field
        })
        const draft = validateInspectorDraft(collection, id, text)
        const result = await commitEncrypted(snapshot, keys, collection, [draft], { signal })
        signal.throwIfAborted()
        if (result.status === 'conflict') throw new CollectionConflictError()
        if (result.status !== 'committed')
          throw new InspectorError(
            'Save unconfirmed. Refresh and check the record before trying again.',
          )
        editable.clear()
        saved = true
      } catch (error) {
        throw safeCollectionError(
          error,
          signal,
          'Couldn’t save. Check the record fields and size, then refresh.',
        )
      }
    },
  }
}
