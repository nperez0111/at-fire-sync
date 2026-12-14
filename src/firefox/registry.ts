import { deviceId, grantKey } from './grants.ts'
import { type Store } from '../core/store.ts'
import { removeCommands } from './command-keys.ts'

export const deviceLifetime = 180 * 86400

// Firefox can delay or omit its device registration. Grants must still be
// visible to the account owner, even before the first Sync request.
export function trackGrant(db: Store, did: string, grantId: string, mobile: boolean) {
  const id = deviceId(grantId)
  const key = grantKey(grantId, mobile)
  db.set(`device-grant:${did}:${id}`, key, deviceLifetime)
}

export function renewGrant(
  db: Store,
  did: string,
  id: string,
  mobile: boolean,
  sessionId?: string,
) {
  db.renew(grantKey(id, mobile), deviceLifetime)
  if (sessionId) db.renew('ios-session:' + sessionId, deviceLifetime)
  db.renew(`device-grant:${did}:${deviceId(id)}`, deviceLifetime)
}

export function deviceGrant(db: Store, did: string, id: string): string | undefined {
  return db.get(`device-grant:${did}:${id}`)
}

export function managedDevices(db: Store, did: string) {
  const devices = db.get('devices:' + did) ?? {}
  const prefix = 'device-grant:' + did + ':'
  for (const k of db.keys(prefix, prefix + '~')) {
    const id = k.slice(prefix.length)
    if (devices[id] || !/^[\w-]{32}$/.test(id)) continue
    const key = db.get(k)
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

// Session sign-out knows its root even when the device index is absent.
export function revokeSession(db: Store, did: string, grantId: string, mobile: boolean) {
  revokeDevice(db, did, deviceId(grantId), grantKey(grantId, mobile))
}

export function revokeDevice(db: Store, did: string, id: string, root = deviceGrant(db, did, id)) {
  const grant = root && db.get(root)
  if (root && grant?.did === did) {
    if (grant.sessionId) db.del('ios-session:' + grant.sessionId)
    db.del(root)
  }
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
