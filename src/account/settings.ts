import { accountTransaction } from './transaction.ts'
import { keys } from '../core/keys.ts'
import { renderPage } from '../http/render.ts'
import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'
import { login } from '../ui/site.tsx'
import { dashboard } from '../ui/settings.tsx'
import type { Device } from '../ui/devices.tsx'
import {
  deviceTransaction,
  deviceGrant,
  revokeDevice,
  managedDevices,
} from '../firefox/registry.ts'
import { onboarding } from './onboarding.ts'

export async function settingsPage(context: Context, path: '/settings' | '/settings/clients') {
  const { db, did, browser, origin } = context
  if (!did || !browser) return renderPage(context, path, login(path), 'picker')
  const start = performance.now()
  const noticeKey = keys.settingsNotice(browser)
  const name = (await db.get(keys.display(did))) || 'Your Firefox Sync'
  const link = await db.get(keys.link(did))
  const binding = link?.secret && link.origin === origin ? hash(link.secret) : undefined
  const welcome = path === '/settings' && !!binding && !!(await onboarding(context))?.lastSuccess
  if (welcome) await db.del(keys.onboarding(browser))
  const change = await db.consume(noticeKey)
  const devices = await Promise.all(
    Object.entries<Pick<Device, 'name' | 'type' | 'pending'>>(await managedDevices(db, did)).map(
      async ([id, { name, type, pending }]) => {
        const key = await deviceGrant(db, did, id)
        const grant = key && (await db.get(key))
        const owned = grant?.did === did
        return {
          id,
          name,
          type,
          pending,
          activity: key && owned ? await db.get(keys.activity(key)) : undefined,
          authorized: key ? !!binding && owned && grant.binding === binding : undefined,
        }
      },
    ),
  )
  devices.sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0))
  const status = (await db.get(keys.syncStatus(did))) || {}
  const loaded = performance.now()
  const response = renderPage(
    context,
    path,
    dashboard({
      welcome,
      devices,
      name,
      did,
      change,
      linked: !!binding,
      status,
      clientsFirst: path === '/settings/clients',
    }),
    'dashboard',
  )
  if (context.timings) {
    context.timings.data = loaded - start
    context.timings.render = performance.now() - loaded
  }
  return response
}

function authenticated({ did, browser, req, origin }: Context) {
  check(did && browser && req.headers.origin === origin, 403)
  return { did, browser }
}

async function selectedDevice(context: Context, includePending = false) {
  const { did, browser } = authenticated(context)
  const { db, body } = context
  check((await db.get(keys.browser(browser))) === did, 403)
  const form = new URLSearchParams(body)
  const id = form.get('id') || ''
  const devices = includePending ? await managedDevices(db, did) : await db.get(keys.devices(did))
  check(/^[\w-]{32}$/.test(id) && devices?.[id], 404)
  const device = devices[id]
  async function notice(disconnected: boolean) {
    const name = typeof device.name === 'string' && device.name.trim() ? device.name : 'Firefox'
    await db.set(keys.settingsNotice(browser), { name, disconnected }, 60)
  }
  return { did, id, devices, form, notice }
}

function clientsRedirect() {
  return new Response(null, { status: 303, headers: { location: '/settings/clients' } })
}

export async function logout(context: Context) {
  const { did, browser } = authenticated(context)
  await accountTransaction(context.db, did, async () => {
    await context.db.del(keys.browser(browser))
    await context.db.del(keys.unlock(browser))
    await context.db.del(keys.setupDraft(browser))
  })
  const response = clientsRedirect()
  response.headers.set(
    'Set-Cookie',
    '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
  )
  return response
}

export async function renameDevice(context: Context) {
  return deviceTransaction(context.db, authenticated(context).did, async () => {
    const { did, id, devices, form, notice } = await selectedDevice(context)
    const name = form.get('name')?.trim()
    check(name && name.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(name))
    devices[id].name = name
    await context.db.set(keys.devices(did), devices)
    await notice(false)
    if (context.req.headers.accept === 'application/json') return { saved: true }
    return clientsRedirect()
  })
}

export async function disconnectDevice(context: Context) {
  const { db } = context
  const { did, id, notice } = await selectedDevice(context, true)
  await revokeDevice(db, did, id)
  await accountTransaction(db, did, async () => {
    if (context.browser && (await db.get(keys.browser(context.browser))) === did) await notice(true)
  })
  return clientsRedirect()
}
