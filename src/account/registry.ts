import { hash, type Store } from '../core/shared.ts'
import { removeCommands } from '../firefox/command-keys.ts'

export const deviceLifetime = 180 * 86400

// Firefox can delay or omit its device registration. Grants must still be
// visible to the account owner, even before the first Sync request.
export function trackGrant(db: Store, did: string, key: string) {
  const id = hash(key.slice(key.indexOf(':') + 1)).slice(0, 32)
  db.set(`device-grant:${did}:${id}`, key, deviceLifetime)
}

export function indexLegacyGrants(db: Store) {
  if (db.get('migration:device-index')) return
  for (const { k } of db.db
    .prepare("SELECT k FROM kv WHERE k GLOB 'session:*' OR k GLOB 'ios-refresh:*'")
    .all()) {
    const grant = db.get(String(k))
    if (grant?.did) trackGrant(db, grant.did, String(k))
  }
  db.set('migration:device-index', true)
}

export function managedDevices(db: Store, did: string) {
  const devices = db.get('devices:' + did) ?? {}
  const prefix = 'device-grant:' + did + ':'
  for (const { k } of db.db
    .prepare('SELECT k FROM kv WHERE k>=? AND k<?')
    .all(prefix, prefix + '~')) {
    const id = String(k).slice(prefix.length)
    if (devices[id] || !/^[\w-]{32}$/.test(id)) continue
    const key = db.get(String(k))
    if (!key || db.get(key)?.did !== did) continue
    const mobile = key.startsWith('ios-refresh:')
    devices[id] = {
      name: `Unregistered Firefox session · ${id.slice(0, 6)}`,
      type: mobile ? 'mobile' : 'desktop',
      pending: true,
    }
  }
  return devices
}

export function removeDevice(db: Store, did: string, id: string) {
  removeCommands(db, did, id)
  const key = db.get('device-grant:' + did + ':' + id)
  if (key) db.del('activity:' + key)
  db.del('device-grant:' + did + ':' + id)
  const devices = db.get('devices:' + did)
  if (devices?.[id]) {
    delete devices[id]
    db.set('devices:' + did, devices)
  }
}

export function deviceGrant(db: Store, did: string, id: string) {
  const index = 'device-grant:' + did + ':' + id
  const saved = db.get(index)
  if (saved) return saved as string
  // Backfill registrations made before the device management page existed.
  for (const row of db.db
    .prepare("SELECT k FROM kv WHERE k LIKE 'session:%' OR k LIKE 'ios-refresh:%'")
    .iterate()) {
    const key = String(row.k)
    if (hash(key.slice(key.indexOf(':') + 1)).slice(0, 32) === id && db.get(key)?.did === did) {
      db.set(index, key, deviceLifetime)
      return key
    }
  }
}
