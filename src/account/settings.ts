import { render } from '../http/protocol.ts'
import { check, hash, type Context } from '../core/shared.ts'
import { login } from '../ui/site.tsx'
import { dashboard } from '../ui/settings.tsx'
import type { Device } from '../ui/devices.tsx'
import { deviceGrant, removeDevice, managedDevices } from './registry.ts'
import { onboarding } from './onboarding.ts'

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

export async function syncUsername(context: Context, did: string) {
  const name = await displayName(context, did)
  return name.startsWith('@') ? name.slice(1) : did
}

export function settingsPage(context: Context, path: '/settings' | '/settings/clients') {
  const { db, did, browser, origin } = context
  if (!did) return render(login(path), '')
  const noticeKey = 'settings-notice:' + browser
  const name = db.get('display:' + did) || 'Your Firefox Sync'
  const link = db.get('link:' + did)
  const binding = link?.secret && link.origin === origin ? hash(link.secret) : undefined
  const welcome = path === '/settings' && !!binding && !!onboarding(context)?.lastSuccess
  if (welcome) db.del('onboarding:' + browser)
  const change = db.get(noticeKey)
  if (change) db.del(noticeKey)
  const devices = Object.entries<Pick<Device, 'name' | 'type' | 'pending'>>(managedDevices(db, did))
    .map(([id, { name, type, pending }]) => {
      const key = deviceGrant(db, did, id)
      const grant = key && db.get(key)
      const owned = grant?.did === did
      return {
        id,
        name,
        type,
        pending,
        activity: owned ? db.get('activity:' + key) : undefined,
        authorized: key ? !!binding && owned && grant.binding === binding : undefined,
      }
    })
    .sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0))
  const session = db.db.prepare('SELECT expires FROM kv WHERE k=?').get('browser:' + browser)
  return render(
    dashboard({
      welcome,
      devices,
      name,
      did,
      change,
      linked: !!binding,
      expires: Number(session?.expires),
      status: db.get('sync-status:' + did) || {},
      clientsFirst: path === '/settings/clients',
    }),
    '',
  )
}

function authenticated({ did, browser, req, origin }: Context) {
  check(did && browser && req.headers.origin === origin, 403)
  return { did, browser }
}

function selectedDevice(context: Context, includePending = false) {
  const { did, browser } = authenticated(context)
  const { db, body } = context
  const form = new URLSearchParams(body)
  const id = form.get('id') || ''
  const devices = includePending ? managedDevices(db, did) : db.get('devices:' + did)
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
  context.db.set('devices:' + did, devices)
  notice(false)
  if (context.req.headers.accept === 'application/json') return { saved: true }
  return clientsRedirect()
}

export function disconnectDevice(context: Context) {
  const { db } = context
  const { did, id, notice } = selectedDevice(context, true)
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
