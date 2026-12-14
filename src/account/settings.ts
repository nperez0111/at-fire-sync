import { render } from '../http/protocol.ts'
import { check, type Context } from '../core/shared.ts'
import { login } from '../ui/site.tsx'
import { deviceList, type Device } from '../ui/devices.tsx'
import { deviceGrant, removeDevice } from './registry.ts'
export { removeDevice, deviceGrant } from './registry.ts'

export async function displayName({ db, oauth }: Context, did: string) {
  const key = 'display:' + did
  const cached = db.get(key)
  if (cached) return cached
  try {
    const identity = await oauth.identityResolver.resolve(did, {
      signal: AbortSignal.timeout(3500),
    })
    if (identity.did === did && identity.handle && identity.handle !== 'handle.invalid') {
      const name = '@' + identity.handle
      db.set(key, name, 3600)
      return name
    }
  } catch {
    // A slow handle lookup should not block an authenticated device.
  }
  return 'AT Fire Sync'
}

export async function settingsPage(context: Context, path: '/settings' | '/settings/clients') {
  const { db, did, browser } = context
  if (!did) return render(login(path), '')
  const noticeKey = 'settings-notice:' + browser
  const name = await displayName(context, did)
  const linked = db.get('link:' + did)
  const effect = 'New Sync requests from this device are blocked immediately.'
  const change = db.get(noticeKey)
  if (change) db.del(noticeKey)
  const devices = Object.entries<Device>(db.get('devices:' + did) || {}).sort(
    (a, b) => Number(b[1].lastAccessTime) - Number(a[1].lastAccessTime),
  )
  return render(deviceList({ devices, name, did, change, effect, linked: !!linked }), '')
}

function authenticated({ did, browser, req, origin }: Context) {
  check(did && browser && req.headers.origin === origin, 403)
  return { did, browser }
}

function selectedDevice(context: Context) {
  const { did, browser } = authenticated(context)
  const { db, body } = context
  const form = new URLSearchParams(body)
  const id = form.get('id') || ''
  const devices = db.get('devices:' + did)
  check(/^[\w-]{32}$/.test(id) && devices?.[id], 404)
  const device = devices[id]
  function notice(disconnected: boolean) {
    const name = typeof device.name === 'string' && device.name.trim() ? device.name : 'Firefox'
    db.set('settings-notice:' + browser, { name, disconnected }, 60)
  }
  return { did, id, devices, form, notice }
}

function clientsRedirect() {
  return new Response(null, { status: 303, headers: { location: '/settings/clients' } })
}

export function logout(context: Context) {
  const { browser } = authenticated(context)
  context.db.del('browser:' + browser)
  const response = clientsRedirect()
  response.headers.set(
    'Set-Cookie',
    '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
  )
  return response
}

export function renameDevice(context: Context) {
  const { did, id, devices, form, notice } = selectedDevice(context)
  const name = form.get('name')?.trim()
  check(name && name.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(name))
  devices[id].name = name
  devices[id].lastAccessTime = Date.now()
  context.db.set('devices:' + did, devices)
  notice(false)
  return clientsRedirect()
}

export function disconnectDevice(context: Context) {
  const { db } = context
  const { did, id, notice } = selectedDevice(context)
  const key = deviceGrant(db, did, id)
  const grant = key && db.get(key)
  if (key && grant?.did === did) {
    if (grant.sessionId) db.del('ios-session:' + grant.sessionId)
    db.del(key)
  }
  removeDevice(db, did, id)
  notice(true)
  return clientsRedirect()
}
