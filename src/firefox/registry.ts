import * as v from 'valibot'
import { deviceIdSchema } from './identity.ts'
import { deviceId, grantKey, type DesktopGrant, type NativeGrant } from './grants.ts'
import { type Store } from '../core/store.ts'
import { keys } from '../core/keys.ts'
import { locked } from '../core/lock.ts'
import { removeCommands } from './command-keys.ts'

export const deviceLifetime = 180 * 86400

// Firefox can delay or omit its device registration. Grants must still be
// visible to the account owner, even before the first Sync request.
export function trackGrant(db: Store, did: string, grantId: string, mobile: boolean) {
  const id = deviceId(grantId)
  const key = grantKey(grantId, mobile)
  db.set(keys.deviceGrant(did, id), key, deviceLifetime)
}

export function renewGrant(db: Store, id: string, grant: DesktopGrant | NativeGrant) {
  const mobile = 'sessionId' in grant
  db.renew(grantKey(id, mobile), deviceLifetime)
  if (mobile) db.renew(keys.mobileSession(grant.sessionId), deviceLifetime)
  db.renew(keys.deviceGrant(grant.did, deviceId(id)), deviceLifetime)
}

export function deviceGrant(db: Store, did: string, id: string): string | undefined {
  return db.get(keys.deviceGrant(did, id))
}

export function managedDevices(db: Store, did: string) {
  const devices = db.get(keys.devices(did)) ?? {}
  const prefix = keys.deviceGrant(did, '')
  for (const k of db.keys(prefix, prefix + '~')) {
    const id = k.slice(prefix.length)
    if (devices[id] || !v.is(deviceIdSchema, id)) continue
    const key = db.get(k)
    if (!key || db.get(key)?.did !== did) continue
    const mobile = key.startsWith(keys.mobileRefresh.prefix)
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
  return revokeDevice(db, did, deviceId(grantId), grantKey(grantId, mobile))
}

// Let in-flight storage finish (including activity writes) before acknowledging
// revocation. Storage queued behind us rechecks its grant under this same lock.
export function revokeDevice(db: Store, did: string, id: string, knownRoot?: string) {
  return locked('sync:' + did, () => {
    const root = knownRoot ?? deviceGrant(db, did, id)
    removeDevice(db, did, id, root)
  })
}

function removeDevice(db: Store, did: string, id: string, root?: string) {
  const grant = root && db.get(root)
  if (root && grant?.did === did) {
    if (grant.sessionId) db.del(keys.mobileSession(grant.sessionId))
    db.del(root)
  }
  removeCommands(db, did, id)
  if (root) db.del(keys.activity(root))
  db.del(keys.deviceGrant(did, id))
  const devices = db.get(keys.devices(did))
  if (devices?.[id]) {
    delete devices[id]
    db.set(keys.devices(did), devices)
  }
}
