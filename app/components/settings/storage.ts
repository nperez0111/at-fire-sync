import { collectionHref, inspectorCollection } from '../../../shared/collections'
import type { SyncStatus } from '../../../shared/settings'

export const numbers = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })

export function size(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let unit = 0
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024
    unit++
  }
  return `${numbers.format(bytes)} ${units[unit]}`
}

export const collectionTitles = new Map([
  ['bookmarks', 'Firefox bookmarks'],
  ['spaces', 'Zen Spaces'],
  ['history', 'Browsing history'],
  ['tabs', 'Open tabs'],
  ['forms', 'Form history'],
  ['crypto', 'Encryption keys'],
  ['keys', 'Encryption keys'],
  ['keyring', 'Encryption keys'],
  ['meta', 'Sync metadata'],
  ['clients', 'Device records'],
  ['logins', 'Saved logins'],
  ['passwords', 'Saved passwords'],
  ['passwords-salted', 'Saved passwords'],
  ['creditcards', 'Payment cards'],
  ['addresses', 'Saved addresses'],
  ['prefs', 'Preferences'],
  ['preferences', 'Preferences'],
  ['addons', 'Add-ons'],
  ['extension-storage', 'Extension data'],
  ['extension-storage-sync', 'Extension data'],
  ['readinglist', 'Reading list'],
])

export function collectionRows(collections: SyncStatus['collections']) {
  return Object.entries(collections ?? {})
    .map(([name, row]) => ({
      ...row,
      name,
      title: collectionTitles.get(name),
      inspector: inspectorCollection(name) ? collectionHref(name) : undefined,
    }))
    .sort((a, b) => b.bytes - a.bytes)
}
