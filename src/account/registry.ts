import { hash, type Store } from '../core/shared.ts'

export const deviceLifetime = 180 * 86400

export function removeDevice(db: Store, did: string, id: string) {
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
