import { hash } from '../core/crypto.ts'
import { type Store } from '../core/store.ts'
import { removeCommands } from '../firefox/command-keys.ts'

export const deviceLifetime = 180 * 86400

// Firefox can delay or omit its device registration. Grants must still be
// visible to the account owner, even before the first Sync request.
export function trackGrant(db: Store, did: string, key: string) {
  const id = hash(key.slice(key.indexOf(':') + 1)).slice(0, 32)
  db.set(`device-grant:${did}:${id}`, key, deviceLifetime)
}

export function deviceGrant(db: Store, did: string, id: string): string | undefined {
  return db.get(`device-grant:${did}:${id}`)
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
  const key = deviceGrant(db, did, id)
  if (key) db.del('activity:' + key)
  db.del('device-grant:' + did + ':' + id)
  const devices = db.get('devices:' + did)
  if (devices?.[id]) {
    delete devices[id]
    db.set('devices:' + did, devices)
  }
}
