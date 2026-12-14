import { deviceLifetime } from '../account/registry.ts'
import { hash, check, type Context } from '../core/shared.ts'
import { desktopClient, iosClient, androidClient } from './identity.ts'

export function deviceId(id: string) {
  return hash(id).slice(0, 32)
}

export function attachedClients(
  { db }: Context,
  did: string,
  id: string,
  client: 'desktop' | 'ios',
  nativeId = iosClient,
) {
  const mobile = client === 'ios'
  const currentId = deviceId(id)
  return Object.entries(db.get('devices:' + did) || {}).map(([key, value]) => {
    const device = value as { type?: string; name?: string; lastAccessTime?: number }
    const current = key === currentId
    return {
      clientId: mobile ? (current ? nativeId : undefined) : desktopClient,
      deviceId: key,
      deviceType: device.type || 'desktop',
      isCurrentSession: current,
      name: device.name,
      lastAccessTime: device.lastAccessTime,
      ...(mobile
        ? {
            userAgent: current
              ? nativeId === androidClient
                ? 'Firefox Android'
                : 'Firefox iOS'
              : 'Firefox',
          }
        : {}),
    }
  })
}

export function updateMobileDevice({ db, body }: Context, did: string, id: string) {
  const current = deviceId(id)
  const key = 'devices:' + did
  const devices = db.get(key) || {}
  const data = JSON.parse(body)
  check(data && (!data.id || data.id === current))
  const device = devices[current] || {
    id: current,
    name: 'Firefox iOS',
    type: 'mobile',
    availableCommands: {},
  }
  for (const field of ['name', 'type', 'pushCallback', 'pushPublicKey', 'pushAuthKey']) {
    if (typeof data[field] === 'string') device[field] = data[field]
    else if (field.startsWith('push') && data[field] === null) delete device[field]
  }
  if (data.availableCommands !== undefined) {
    const commands = data.availableCommands
    check(
      commands &&
        typeof commands === 'object' &&
        !Array.isArray(commands) &&
        Object.values(commands).every((v) => typeof v === 'string'),
    )
    device.availableCommands = commands
  }
  device.pushEndpointExpired = false
  device.lastAccessTime = Date.now()
  devices[current] = device
  db.set('device-grant:' + did + ':' + current, 'ios-refresh:' + id, deviceLifetime)
  db.set(key, devices)
  return device
}

export function updateDesktopDevice({ db }: Context, user: string, id: string, data: object) {
  const current = deviceId(id)
  const devices = db.get('devices:' + user) || {}
  db.set('device-grant:' + user + ':' + current, 'session:' + id, deviceLifetime)
  devices[current] = { ...devices[current], ...data, id: current, lastAccessTime: Date.now() }
  db.set('devices:' + user, devices)
  return devices[current]
}

export function listDevices({ db }: Context, did: string, id: string, mobile: boolean) {
  const current = deviceId(id)
  return Object.entries(db.get('devices:' + did) || {}).map(([key, device]) => ({
    ...(mobile && {
      name: 'Firefox',
      type: 'desktop',
      availableCommands: {},
      pushEndpointExpired: false,
    }),
    ...(device as object),
    ...(mobile && { id: key, location: {} }),
    isCurrentDevice: key === current,
  }))
}
