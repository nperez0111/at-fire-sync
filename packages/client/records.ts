import {
  sealed,
  type LocalCrypto,
  type Snapshot,
  type WriteResult,
  type FormEntry,
  type Address,
  type CreditCard,
  type Extension,
  type Preferences,
  type CustomRecord,
} from './types.js'
import * as v from 'valibot'
import { history, password, tabs } from './views.js'
import { integer, nonempty, object, parse, required, text } from './validation.js'
import { SyncConflictError } from './storage.js'
import { newId } from './writes.js'

type Fields = Record<string, unknown>
export type Format<T> = {
  name: string
  decode: (value: unknown) => T
  fields?: readonly string[]
  id?: (input: Fields) => string
  /** Device and application records reuse a fixed ID after deletion. */
  singleton?: boolean
  ttl?: number
  merge: (patch: Fields, previous?: Fields) => Fields
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid Sync record fields')
}

function web(value: unknown) {
  const uri = required(value)
  try {
    const parsed = new URL(uri)
    if (['http:', 'https:'].includes(parsed.protocol)) return parsed
  } catch {
    // URL parser exceptions can include the sensitive input.
  }
  throw new Error('Expected an HTTP(S) URL')
}

function origin(value: unknown) {
  const parsed = web(value)
  check(
    !parsed.username &&
      !parsed.password &&
      parsed.pathname === '/' &&
      !parsed.search &&
      !parsed.hash,
  )
  return parsed.origin
}

function validateJson(value: unknown): void {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    Number.isFinite(value)
  )
    return
  if (Array.isArray(value)) {
    for (const item of value) validateJson(item)
    return
  }
  const fields = object(value)
  check(
    Object.getPrototypeOf(fields) === Object.prototype || Object.getPrototypeOf(fields) === null,
  )
  for (const field of Object.values(fields)) validateJson(field)
}

// Each operation reads only its target and publishes once against the pinned head.
export function recordWrites<T>(snapshot: Snapshot, crypto: LocalCrypto, format: Format<T>) {
  const { name, fields, ttl } = format
  async function write(
    mode: 'create' | 'update' | 'delete',
    target?: string,
    input?: unknown,
  ): Promise<WriteResult> {
    try {
      const patch = mode === 'delete' ? {} : structuredClone(object(input))
      validateJson(patch)
      const id = mode === 'create' ? (format.id ? format.id(patch) : newId()) : text(target)
      check(/^[ -~]{1,64}$/.test(id))
      if (mode === 'create' && format.id && patch.id === id) delete patch.id
      check(!('id' in patch) && !('deleted' in patch))
      const keys = Object.keys(patch)
      if (mode === 'update') check(keys.length)
      if (fields) check(keys.every((key) => fields.includes(key)))
      const row = (await snapshot.getMany(name, [id])).get(id)
      let previous: Fields | undefined
      if (mode === 'create') {
        if (row) {
          if (!format.singleton || row.id !== id) throw new Error('Sync record already exists')
          const current = object(await crypto.decrypt(name, row))
          if (current.id !== id || current.deleted !== true)
            throw new Error('Sync record already exists')
        }
      } else {
        if (!row || row.id !== id) throw new Error('Missing Sync record')
        previous = object(await crypto.decrypt(name, row))
        check(previous.id === id && (previous.deleted === undefined || previous.deleted === false))
        const view = object(format.decode(previous))
        if (fields) check(view.kind !== 'unsupported' && view.kind !== 'deleted')
      }
      const value =
        mode === 'delete' ? { id, deleted: true } : { ...format.merge(patch, previous), id }
      if (mode !== 'delete') {
        const view = object(format.decode(value))
        if (fields) check(view.kind !== 'unsupported' && view.kind !== 'deleted')
      }
      const encrypted = await crypto.encrypt(name, value)
      return await snapshot.commit({
        [sealed]: true,
        did: snapshot.did,
        keyId: snapshot.keyId,
        ifRevision: snapshot.revision,
        collection: name,
        targetId: id,
        records: [ttl ? { ...encrypted, ttl } : encrypted],
      })
    } catch (error) {
      if (error instanceof SyncConflictError) return { status: 'conflict' }
      throw error
    }
  }
  return {
    create: (input: unknown) => write('create', undefined, input),
    update: (id: string, patch: unknown) => write('update', id, patch),
    delete: (id: string) => write('delete', id),
  }
}

const visitsSchema = v.pipe(
  v.array(
    v.object({
      dateMicros: v.pipe(integer, v.minValue(1)),
      type: v.pipe(integer, v.minValue(1), v.maxValue(9)),
    }),
  ),
  v.nonEmpty(),
)

export const historyFormat: Format<ReturnType<typeof history>> = {
  name: 'history',
  decode: history,
  fields: ['url', 'title', 'visits'],
  ttl: 60 * 86400,
  merge({ url, title, visits }, previous) {
    const result: Fields = { ...previous }
    if (!previous || url !== undefined) {
      web(url)
      result.histUri = url
    }
    if (title !== undefined) result.title = text(title)
    if (!previous || visits !== undefined) {
      result.visits = parse(visitsSchema, visits).map(({ dateMicros, type }) => ({
        date: dateMicros,
        type,
      }))
    }
    return result
  },
}

export const tabsFormat: Format<ReturnType<typeof tabs>> = {
  name: 'tabs',
  singleton: true,
  decode: tabs,
  fields: ['clientName', 'tabs'],
  ttl: 180 * 86400,
  id: ({ id }) => required(id),
  merge(patch, previous) {
    const result = { ...previous, ...patch }
    required(result.clientName)
    if (!previous || 'tabs' in patch) {
      check(Array.isArray(patch.tabs))
      result.tabs = patch.tabs.map((item) => {
        const tab = object(item)
        text(tab.title)
        check(Array.isArray(tab.urlHistory) && tab.urlHistory.length)
        tab.urlHistory.forEach(web)
        const lastUsed = tab.lastUsed ?? Math.floor(Date.now() / 1000)
        check(typeof lastUsed === 'number' && Number.isSafeInteger(lastUsed) && lastUsed >= 0)
        return { ...tab, lastUsed }
      })
    }
    return result
  },
}

export const passwordFormat: Format<ReturnType<typeof password>> = {
  name: 'passwords',
  decode: password,
  fields: [
    'hostname',
    'username',
    'password',
    'formSubmitURL',
    'httpRealm',
    'usernameField',
    'passwordField',
  ],
  id: () => `{${crypto.randomUUID()}}`,
  merge(patch, previous) {
    const now = Date.now()
    const result: Fields = {
      ...(previous ?? { timeCreated: now, usernameField: '', passwordField: '' }),
      ...patch,
    }
    if (!previous || 'hostname' in patch) result.hostname = origin(result.hostname)
    text(result.username)
    required(result.password)
    if (result.httpRealm != null) {
      required(result.httpRealm)
      check(result.formSubmitURL == null)
      result.formSubmitURL = null
    } else {
      result.httpRealm = null
      result.formSubmitURL ??= ''
      if (result.formSubmitURL !== '' && (!previous || 'formSubmitURL' in patch))
        result.formSubmitURL = origin(result.formSubmitURL)
    }
    if (result.password !== previous?.password) result.timePasswordChanged = now
    return result
  },
}

const form = v.object({ name: v.string(), value: v.string() })
export const formFormat: Format<FormEntry> = {
  name: 'forms',
  fields: ['name', 'value'],
  ttl: 3 * 365 * 86400,
  decode(value) {
    const row = object(value)
    if (row.deleted === true) return { kind: 'deleted' }
    if (!('name' in row)) return { kind: 'unsupported' }
    return { kind: 'form', ...parse(form, row) }
  },
  merge(patch, previous) {
    const result = { ...previous, ...patch }
    required(result.name)
    required(result.value)
    return result
  },
}

const firefox = '{ec8030f7-c20a-464f-9b0e-13a3a9e97384}'
const prefsSchema = v.record(
  nonempty,
  v.nullable(
    v.union([
      v.string(),
      v.boolean(),
      v.pipe(integer, v.minValue(-2147483648), v.maxValue(2147483647)),
    ]),
  ),
)
export const preferenceFormat: Format<Preferences> = {
  name: 'prefs',
  singleton: true,
  fields: ['value'],
  id: () => btoa(firefox).replaceAll('+', '-').replaceAll('/', '_'),
  decode(value) {
    const row = object(value)
    if (row.deleted === true) return { kind: 'deleted' }
    if (!row.value || Array.isArray(row.value)) return { kind: 'unsupported' }
    return { kind: 'preferences', value: parse(prefsSchema, object(row.value)) }
  },
  merge(patch, previous) {
    const changes = object(patch.value)
    check(Object.keys(changes).length)
    return { ...previous, value: { ...(previous && object(previous.value)), ...changes } }
  },
}

const addon = v.object({
  addonID: nonempty,
  applicationID: v.string(),
  source: v.string(),
  enabled: v.boolean(),
})
export const extensionFormat: Format<Extension> = {
  name: 'addons',
  fields: ['addonID', 'enabled'],
  decode(value) {
    const row = object(value)
    if (row.deleted === true) return { kind: 'deleted' }
    if (!('addonID' in row)) return { kind: 'unsupported' }
    return { kind: 'extension', ...parse(addon, row) }
  },
  merge(patch, previous) {
    if (previous) check(!('addonID' in patch))
    return { applicationID: firefox, source: 'amo', ...previous, ...patch }
  },
}

const addressFields = [
  'name',
  'given-name',
  'additional-name',
  'family-name',
  'organization',
  'street-address',
  'address-level1',
  'address-level2',
  'address-level3',
  'postal-code',
  'country',
  'tel',
  'email',
]
const addressSchema = v.object(
  Object.fromEntries(addressFields.map((key) => [key, v.optional(v.string())])),
)
const optionalCardText = v.nullish(v.string())
const cardSchema = v.object({
  'cc-name': optionalCardText,
  'cc-label': optionalCardText,
  'cc-type': optionalCardText,
  'cc-number': nonempty,
  'cc-exp-month': integer,
  'cc-exp-year': integer,
})
const cardPatch = v.strictObject({
  'cc-name': v.optional(v.string()),
  'cc-label': v.optional(v.string()),
  'cc-type': v.optional(v.string()),
  'cc-number': v.optional(v.pipe(v.string(), v.regex(/^\d{12,19}$/))),
  'cc-exp-month': v.optional(v.pipe(integer, v.minValue(1), v.maxValue(12))),
  'cc-exp-year': v.optional(v.pipe(integer, v.minValue(1000), v.maxValue(9999))),
})

function autofill(version: number, fields: string[]) {
  return {
    fields,
    merge(patch: Fields, previous?: Fields) {
      check(Object.keys(patch).length)
      const now = Date.now()
      const entry = previous
        ? object(previous.entry)
        : { version, timeCreated: now, timeLastUsed: 0, timesUsed: 0 }
      if (version === 3) parse(cardPatch, patch)
      return { ...previous, entry: { ...entry, ...patch, timeLastModified: now } }
    },
  }
}

export const addressFormat: Format<Address> = {
  name: 'addresses',
  ...autofill(1, addressFields),
  decode(value) {
    const row = object(value)
    if (row.deleted === true) return { kind: 'deleted' }
    if (!row.entry || object(row.entry).version !== 1) return { kind: 'unsupported' }
    return { kind: 'address', entry: parse(addressSchema, row.entry) }
  },
}
export const cardFormat: Format<CreditCard> = {
  name: 'creditcards',
  ...autofill(3, Object.keys(cardPatch.entries)),
  decode(value) {
    const row = object(value)
    if (row.deleted === true) return { kind: 'deleted' }
    if (!row.entry || object(row.entry).version !== 3) return { kind: 'unsupported' }
    const {
      'cc-name': name,
      'cc-label': label,
      'cc-type': type,
      ...fields
    } = parse(cardSchema, row.entry)
    return {
      kind: 'creditCard',
      entry: {
        ...fields,
        ...(name != null && { 'cc-name': name }),
        ...(label != null && { 'cc-label': label }),
        ...(type != null && { 'cc-type': type }),
      },
    }
  },
}

const reserved = new Set([
  'crypto',
  'meta',
  'bookmarks',
  'clients',
  'history',
  'tabs',
  'passwords',
  'forms',
  'addresses',
  'creditcards',
  'prefs',
  'addons',
  'extension-storage',
  'extension-storage-sync',
  'keyring',
  'passwords-salted',
  'readinglist',
])
export function customFormat(name: string): Format<CustomRecord> {
  if (typeof name !== 'string' || reserved.has(name))
    throw new Error('Expected a custom Sync collection')
  return {
    name,
    id: ({ id }) => required(id),
    decode: (value) => object(value) as CustomRecord,
    merge: (patch, previous) => ({ ...previous, ...patch }),
  }
}
