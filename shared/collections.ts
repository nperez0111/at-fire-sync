export function inspectorCollection(name: string) {
  return /^[\w.-]{1,32}$/.test(name) && !['.', '..', '__proto__'].includes(name)
}

export function collectionHref(name: string): string {
  return inspectorCollection(name) ? `/settings/collections/${name}` : '/settings'
}

// Keep device commands, key material, credentials, autofill, preferences and
// extension state out of the generic writer, even for direct API requests.
const protectedCollections = new Set([
  'crypto',
  'meta',
  'clients',
  'keyring',
  'keys',
  'passwords',
  'passwords-salted',
  'logins',
  'creditcards',
  'addresses',
  'prefs',
  'preferences',
  'addons',
  'extension-storage',
  'extension-storage-sync',
  'readinglist',
  'bookmarks',
  'spaces',
])

export function collectionEditable(name: string): boolean {
  // Only the canonical Zen collection gets the raw editor, not case variants.
  if (name === 'spaces') return true
  return inspectorCollection(name) && !protectedCollections.has(name.toLowerCase())
}

// The timeline scans all history; the JSON inspector reads one small page at a time.
export const historyPageSize = 100
