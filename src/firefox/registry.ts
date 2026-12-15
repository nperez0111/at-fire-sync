import * as v from 'valibot'
import { deviceIdSchema } from './identity.ts'
import { deviceId, grantKey, linked, type DesktopGrant, type NativeGrant } from './grants.ts'
import { type Store } from '../core/store.ts'
import { keys } from '../core/keys.ts'
import { check } from '../core/validation.ts'
import { removeCommands } from './command-keys.ts'

export const deviceLifetime = 180 * 86400

// Serialize account mutations with Sync, reset and revocation across replicas.
export function deviceTransaction<T>(db: Store, did: string, run: () => Promise<T>) {
  return db.locked('sync:' + did, () => db.transaction(run))
}

// Authentication may have completed before a concurrent disconnect took the lock.
export async function withGrant<T>(
  db: Store,
  key: string,
  run: (grant: DesktopGrant | NativeGrant) => Promise<T>,
  did?: string,
) {
  const owner = did ?? (await db.get(key))?.did
  check(owner, 401)
  return deviceTransaction(db, owner, async () => {
    const grant = await db.get(key)
    check(grant?.did === owner && (await linked(db, grant)), 401)
    return run(grant)
  })
}

// Firefox can delay or omit its device registration. Grants must still be
// visible to the account owner, even before the first Sync request.
export async function trackGrant(db: Store, did: string, grantId: string, mobile: boolean) {
  const id = deviceId(grantId)
  const key = grantKey(grantId, mobile)
  await db.set(keys.deviceGrant(did, id), key, deviceLifetime)
}

export async function renewGrant(db: Store, id: string, grant: DesktopGrant | NativeGrant) {
  const mobile = 'sessionId' in grant
  await db.renew(grantKey(id, mobile), deviceLifetime)
  if (mobile) await db.renew(keys.mobileSession(grant.sessionId), deviceLifetime)
  await db.renew(keys.deviceGrant(grant.did, deviceId(id)), deviceLifetime)
}

export async function deviceGrant(db: Store, did: string, id: string): Promise<string | undefined> {
  return await db.get(keys.deviceGrant(did, id))
}

export async function managedDevices(db: Store, did: string) {
  const devices = (await db.get(keys.devices(did))) ?? {}
  const prefix = keys.deviceGrant(did, '')
  for (const k of await db.keys(prefix, prefix + '~')) {
    const id = k.slice(prefix.length)
    if (devices[id] || !v.is(deviceIdSchema, id)) continue
    const key = await db.get(k)
    if (!key || (await db.get(key))?.did !== did) continue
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
export async function revokeSession(db: Store, did: string, grantId: string, mobile: boolean) {
  return revokeDevice(db, did, deviceId(grantId), grantKey(grantId, mobile))
}

// Let in-flight storage finish (including activity writes) before acknowledging
// revocation. Storage queued behind us rechecks its grant under this same lock.
export async function revokeDevice(db: Store, did: string, id: string, knownRoot?: string) {
  return deviceTransaction(db, did, async () => {
    const root = knownRoot ?? (await deviceGrant(db, did, id))
    await removeDevice(db, did, id, root)
  })
}

async function removeDevice(db: Store, did: string, id: string, root?: string) {
  const grant = root && (await db.get(root))
  if (root && grant?.did === did) {
    if (grant.sessionId) await db.del(keys.mobileSession(grant.sessionId))
    await db.del(root)
  }
  await removeCommands(db, did, id)
  if (root) await db.del(keys.activity(root))
  await db.del(keys.deviceGrant(did, id))
  const devices = await db.get(keys.devices(did))
  if (devices?.[id]) {
    delete devices[id]
    await db.set(keys.devices(did), devices)
  }
}
