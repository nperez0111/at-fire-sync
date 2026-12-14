import { deviceLifetime } from '../account/registry.ts'
import { hash } from '../core/crypto.ts'
import { check } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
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

export function updateDevice({ db, body }: Context, did: string, id: string, mobile: boolean) {
  const current = deviceId(id)
  const key = 'devices:' + did
  const devices = db.get(key) || {}
  const data = JSON.parse(body)
  check(data && typeof data === 'object' && !Array.isArray(data))
  check(data.id === undefined || data.id === current)
  const device = devices[current] || {
    id: current,
    name: mobile ? 'Firefox iOS' : 'Firefox',
    type: mobile ? 'mobile' : 'desktop',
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
    device.availableCommands = Object.fromEntries(
      Object.entries(commands).filter(([name]) =>
        /^(?!(?:__proto__|constructor|prototype)$)[\w./:-]{1,100}$/.test(name),
      ),
    )
  }
  device.pushEndpointExpired = false
  device.lastAccessTime = Date.now()
  devices[current] = device
  db.set(
    'device-grant:' + did + ':' + current,
    (mobile ? 'ios-refresh:' : 'session:') + id,
    deviceLifetime,
  )
  db.set(key, devices)
  return device
}

export function listDevices({ db }: Context, did: string, id: string, mobile: boolean) {
  const current = deviceId(id)
  return Object.entries<Record<string, unknown>>(db.get('devices:' + did) || {}).map(
    ([key, device]) => ({
      id: key,
      name: device.name ?? 'Firefox',
      type: device.type ?? 'desktop',
      availableCommands: device.availableCommands ?? {},
      lastAccessTime: device.lastAccessTime,
      pushEndpointExpired: device.pushEndpointExpired ?? false,
      ...(mobile && { location: {} }),
      isCurrentDevice: key === current,
    }),
  )
}
