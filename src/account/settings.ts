import { accountTransaction } from './transaction.ts'
import { keys } from '../core/keys.ts'
import { syncErrors, type SettingsData, type SyncStatus } from '../../shared/settings.ts'
import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { type Context } from '../http/context.ts'
import {
  deviceTransaction,
  revokeDeviceInTransaction,
  managedDevices,
} from '../firefox/registry.ts'
import { onboarding } from './onboarding.ts'
import type { H3Event } from 'h3'
import { clearPickerCookie, consumePicker } from './picker.ts'

export async function settingsPage(context: Context, path: '/settings' | '/settings/clients') {
  const { db, did, browser, origin } = context
  if (!did || !browser) return { redirect: `/signin?returnTo=${path}` }
  const start = performance.now()
  const noticeKey = keys.settingsNotice(browser)
  const name = (await db.get(keys.display(did))) || 'Your Firefox Sync'
  const link = await db.get(keys.link(did))
  const binding = link?.secret && link.origin === origin ? hash(link.secret) : undefined
  const devices = await managedDevices(db, did, binding)
  const { lastSuccess, lastFailure, error, bytes, collections }: SyncStatus =
    (await db.get(keys.syncStatus(did))) || {}
  const welcome = path === '/settings' && !!binding && !!(await onboarding(context))?.lastSuccess
  if (welcome) await db.del(keys.onboarding(browser))
  const change = await db.consume(noticeKey)
  const loaded = performance.now()
  const response = Response.json({
    welcome,
    devices,
    name,
    did,
    change,
    linked: !!binding,
    status: {
      lastSuccess,
      lastFailure,
      bytes,
      collections,
      error: error && !syncErrors.includes(error) ? 'unknown' : error,
    },
  } satisfies SettingsData)
  if (context.timings) {
    const finished = performance.now()
    context.timings.data = loaded - start
    context.timings.render = finished - loaded
    response.headers.append('server-timing', `dashboard;dur=${(finished - start).toFixed(2)}`)
  }
  return response
}

function authenticated({ did, browser, req, origin }: Context) {
  check(did && browser && req.headers.origin === origin, 403)
  return { did, browser }
}

async function selectedDevice(context: Context) {
  const { did, browser } = authenticated(context)
  const { db, body } = context
  check((await db.get(keys.browser(browser))) === did, 403)
  const form = new URLSearchParams(body)
  const id = form.get('id') || ''
  check(/^[\w-]{32}$/.test(id), 404)
  async function notice(value: unknown, disconnected: boolean) {
    const name = typeof value === 'string' && value.trim() ? value : 'Firefox'
    await db.set(keys.settingsNotice(browser), { name, disconnected }, 60)
  }
  return { did, id, form, notice }
}

function clientsRedirect() {
  return new Response(null, { status: 303, headers: { location: '/settings/clients' } })
}

export async function logout(context: Context, event: H3Event) {
  const { did, browser } = authenticated(context)
  await accountTransaction(context.db, did, async () => {
    await context.db.del(keys.browser(browser))
    await context.db.del(keys.unlock(browser))
    await context.db.del(keys.setupDraft(browser))
    await consumePicker(context.db, event)
  })
  clearPickerCookie(event)
  const response = clientsRedirect()
  response.headers.set(
    'Set-Cookie',
    '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
  )
  return response
}

export async function renameDevice(context: Context) {
  return deviceTransaction(context.db, authenticated(context).did, async () => {
    const { did, id, form, notice } = await selectedDevice(context)
    const devices = await context.db.get(keys.devices(did))
    check(devices?.[id], 404)
    const name = form.get('name')?.trim()
    check(name && name.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(name))
    devices[id].name = name
    await context.db.set(keys.devices(did), devices)
    await notice(name, false)
    if (context.req.headers.accept === 'application/json') return { saved: true }
    return clientsRedirect()
  })
}

export async function disconnectDevice(context: Context) {
  const { db } = context
  return deviceTransaction(db, authenticated(context).did, async () => {
    const { did, id, notice } = await selectedDevice(context)
    const name = await revokeDeviceInTransaction(db, did, id)
    await notice(name, true)
    return clientsRedirect()
  })
}
