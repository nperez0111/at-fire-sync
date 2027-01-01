import * as v from 'valibot'
import { withSyncLock } from '../account/transaction.ts'
import type { Device } from '../../shared/settings.ts'
import { deviceIdSchema } from './identity.ts'
import { deviceId, grantKey, linked, type DesktopGrant, type NativeGrant } from './grants.ts'
import { type Store } from '../core/store.ts'
import { keys } from '../core/keys.ts'
import { check, checkAuth } from '../core/validation.ts'
import { removeCommands } from './command-keys.ts'

export const deviceLifetime = 180 * 86400

// Serialize account mutations with Sync, reset and revocation across replicas.
export function deviceTransaction<T>(db: Store, did: string, run: () => Promise<T>) {
  return withSyncLock(db, did, () => db.transaction(run))
}

// Authentication may have completed before a concurrent disconnect took the lock.
export async function withGrant<T>(
  db: Store,
  key: string,
  run: (grant: DesktopGrant | NativeGrant) => Promise<T>,
  did?: string,
) {
  const owner = did ?? (await db.get(key))?.did
  checkAuth(owner, 'grant_lookup')
  return deviceTransaction(db, owner, async () => {
    const grant = await db.get(key)
    checkAuth(grant?.did === owner && (await linked(db, grant)), 'grant_validation')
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

const pendingName = (id: string) => `Unregistered Firefox session · ${id.slice(0, 6)}`

export async function managedDevices(db: Store, did: string, binding?: string) {
  const devices = new Map<string, Device>()
  for (const [id, { name, type }] of Object.entries<Device>(
    (await db.get(keys.devices(did))) ?? {},
  )) {
    devices.set(id, { id, name, type })
  }
  const prefix = keys.deviceGrant(did, '')
  for await (const { key: k, value: root } of db.scan(prefix, prefix + '~')) {
    const id = k.slice(prefix.length)
    if (!v.is(deviceIdSchema, id) || !root) continue
    const grant = await db.get(root)
    const owned = grant?.did === did
    const device = devices.get(id)
    if (!device && !owned) continue
    devices.set(id, {
      ...(device ?? {
        id,
        name: pendingName(id),
        type: root.startsWith(keys.mobileRefresh.prefix) ? 'mobile' : 'desktop',
        pending: true,
      }),
      authorized: !!binding && owned && grant.binding === binding,
      activity: owned ? await db.get(keys.activity(root)) : undefined,
    })
  }
  return [...devices.values()].sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0))
}

// Session sign-out knows its root even when the device index is absent.
export async function revokeMobileSession(db: Store, did: string, grantId: string) {
  return deviceTransaction(db, did, () =>
    revokeDeviceInTransaction(db, did, deviceId(grantId), { root: keys.mobileRefresh(grantId) }),
  )
}

// Let in-flight storage finish (including activity writes) before acknowledging
// revocation. Storage queued behind us rechecks its grant under this same lock.
export async function revokeDeviceInTransaction(
  db: Store,
  did: string,
  id: string,
  known?: { root: string; session?: DesktopGrant },
) {
  const root = known?.root ?? (await deviceGrant(db, did, id))
  const grant = known?.session ?? (root && (await db.get(root)))
  const devices = await db.get(keys.devices(did))
  const device = devices?.[id]
  check(known || device || grant?.did === did, 404)
  if (root && grant?.did === did) {
    if (grant.sessionId) await db.del(keys.mobileSession(grant.sessionId))
    await db.del(root)
    await db.del(keys.activity(root))
  }
  await removeCommands(db, did, id)
  await db.del(keys.deviceGrant(did, id))
  if (device) {
    delete devices[id]
    await db.set(keys.devices(did), devices)
  }
  return device ? device.name : pendingName(id)
}
