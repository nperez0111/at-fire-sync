import * as v from 'valibot'
import { trackGrant } from './registry.ts'
import { deviceId } from './grants.ts'
import { keys } from '../core/keys.ts'
import { check, json, jsonObject, parse } from '../core/validation.ts'
import { type Context } from '../http/context.ts'
import { desktopClient, androidClient, iosClient } from './identity.ts'

export function attachedClients(
  { db }: Context,
  did: string,
  id: string,
  nativeId: string | undefined,
) {
  const mobile = nativeId !== undefined
  const userAgent =
    nativeId === androidClient
      ? 'Firefox Android'
      : nativeId === iosClient
        ? 'Firefox iOS'
        : 'Firefox'
  const currentId = deviceId(id)
  return Object.entries(db.get(keys.devices(did)) || {}).map(([key, value]) => {
    const device = value as { type?: string; name?: string; lastAccessTime?: number }
    const current = key === currentId
    return {
      clientId: mobile ? (current ? nativeId : undefined) : desktopClient,
      deviceId: key,
      deviceType: device.type || 'desktop',
      isCurrentSession: current,
      name: device.name,
      lastAccessTime: device.lastAccessTime,
      ...(mobile && { userAgent: current ? userAgent : 'Firefox' }),
    }
  })
}

const commandsSchema = v.pipe(
  jsonObject,
  v.check((map) => Object.values(map).every((value) => typeof value === 'string')),
)

export function updateDevice({ db, body }: Context, did: string, id: string, mobile: boolean) {
  const current = deviceId(id)
  const key = keys.devices(did)
  const devices = db.get(key) || {}
  const data = parse(v.pipe(json, jsonObject), body)
  check(data.id === undefined || data.id === current)
  const device = devices[current] || {
    id: current,
    name: mobile ? 'Firefox Mobile' : 'Firefox',
    type: mobile ? 'mobile' : 'desktop',
    availableCommands: {},
  }
  for (const field of ['name', 'type', 'pushCallback', 'pushPublicKey', 'pushAuthKey']) {
    if (typeof data[field] === 'string') device[field] = data[field]
    else if (field.startsWith('push') && data[field] === null) delete device[field]
  }
  if (data.availableCommands !== undefined) {
    const commands = parse(commandsSchema, data.availableCommands)
    device.availableCommands = Object.fromEntries(
      Object.entries(commands).filter(([name]) =>
        /^(?!(?:__proto__|constructor|prototype)$)[\w./:-]{1,100}$/.test(name),
      ),
    )
  }
  device.pushEndpointExpired = false
  device.lastAccessTime = Date.now()
  devices[current] = device
  trackGrant(db, did, id, mobile)
  db.set(key, devices)
  return device
}

export function listDevices({ db }: Context, did: string, id: string, mobile: boolean) {
  const current = deviceId(id)
  return Object.entries<Record<string, unknown>>(db.get(keys.devices(did)) || {}).map(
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
