import * as v from 'valibot'
import type { Bookmark, DeviceTabs, HistoryEntry, Password } from './types.js'
import { integer, object, parse } from './validation.js'

const title = v.nullish(v.string(), '')
const link = v.object({ parentid: v.string(), title, bmkUri: v.string() })
const folder = v.object({ parentid: v.nullish(v.string()), title, children: v.array(v.string()) })
const separator = v.object({ parentid: v.string() })

export function bookmark(value: unknown): Bookmark {
  const row = object(value)
  if (row.deleted === true) return { kind: 'deleted' }
  switch (row.type) {
    case 'bookmark': {
      const { parentid, title, bmkUri } = parse(link, row)
      const date = row.dateAdded
      return {
        kind: 'bookmark',
        parentId: parentid,
        title,
        url: bmkUri,
        ...(typeof date === 'number' &&
          Number.isSafeInteger(date) &&
          date > 0 && { dateAdded: date }),
      }
    }
    case 'folder': {
      const { parentid, title, children } = parse(folder, row)
      return { kind: 'folder', ...(parentid != null && { parentId: parentid }), title, children }
    }
    case 'separator':
      return { kind: 'separator', parentId: parse(separator, row).parentid }
    default:
      return { kind: 'unsupported' }
  }
}

const page = v.object({
  histUri: v.string(),
  title: v.nullish(v.string()),
  visits: v.array(v.object({ date: integer, type: integer })),
})

export function history(value: unknown): HistoryEntry {
  const row = object(value)
  if (row.deleted === true) return { kind: 'deleted' }
  if (!('histUri' in row)) return { kind: 'unsupported' }
  const { histUri, title, visits } = parse(page, row)
  return {
    kind: 'history',
    url: histUri,
    ...(title != null && { title }),
    visits: visits.map(({ date, type }) => ({ dateMicros: date, type })),
  }
}

// Older clients may send fractional seconds or numeric strings.
const timestamp = v.pipe(
  v.union([v.number(), v.string()]),
  v.transform((value) => Math.floor(Number(value))),
  integer,
)
const tab = v.object({
  title,
  urlHistory: v.array(v.string()),
  lastUsed: v.nullish(timestamp),
  icon: v.nullish(v.string()),
  index: v.optional(integer),
  windowId: v.optional(v.string()),
  tabGroupId: v.optional(v.string()),
  pinned: v.optional(v.boolean()),
  inactive: v.optional(v.boolean()),
})
const device = v.object({ clientName: v.string(), tabs: v.array(tab) })

export function tabs(value: unknown): DeviceTabs {
  const row = object(value)
  if (row.deleted === true) return { kind: 'deleted' }
  if (!('tabs' in row)) return { kind: 'unsupported' }
  const { clientName, tabs } = parse(device, row)
  return {
    kind: 'tabs',
    clientName,
    tabs: tabs.map(({ lastUsed, ...fields }) =>
      lastUsed == null ? fields : { ...fields, lastUsed },
    ),
  }
}

const login = v.object({
  hostname: v.string(),
  username: v.nullish(v.string(), ''),
  password: v.string(),
  formSubmitURL: v.nullish(v.string()),
  httpRealm: v.nullish(v.string()),
  usernameField: v.optional(v.string()),
  passwordField: v.optional(v.string()),
})

export function password(value: unknown): Password {
  const row = object(value)
  if (row.deleted === true) return { kind: 'deleted' }
  if (!('hostname' in row)) return { kind: 'unsupported' }
  return { kind: 'password', ...parse(login, row) }
}
