import { accountTransaction } from './transaction.ts'
import { readAccountSpace } from './space-read.ts'
import { overviewSummary } from '../space/overview.ts'
import { UnsupportedFormat } from '../space/format.ts'
import { SpaceFailure } from '../space/personal.ts'
import { ProviderFailure } from '../space/remote.ts'
import { log } from '../core/log.ts'
import { SummaryTrace } from '../space/summary-trace.ts'
import { keys } from '../core/keys.ts'
import {
  syncErrors,
  type AccountPageData,
  type SettingsData,
  type SpaceIssue,
  type SyncStatus,
  type WorkspaceData,
} from '../../shared/settings.ts'
import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import type { Context, RequestContext } from '../http/context.ts'
import {
  deviceTransaction,
  revokeDeviceInTransaction,
  managedDevices,
} from '../firefox/registry.ts'
import { onboarding } from './onboarding.ts'
import type { H3Event } from 'h3'
import { clearPickerCookie, consumePicker } from './picker.ts'
import { continuityBinding, pageBinding, trustBinding } from './page-binding.ts'
import type { Link } from '../firefox/link.ts'
import { collectionPath } from '../../shared/auth.ts'
import { clearBrowser } from './revoke.ts'

export async function workspaceData(
  context: Context,
  did: string,
  link?: Link,
): Promise<WorkspaceData> {
  const name = (await context.db.get(keys.display(did))) || 'Your Firefox Sync'
  const continuity = await continuityBinding(context)
  return {
    did,
    name,
    binding: pageBinding(context),
    continuityBinding: continuity,
    keyId: link?.kid,
    trustBinding: await trustBinding(context, link, continuity),
  }
}

export async function libraryPage(context: Context) {
  const { did, db, origin, url } = context
  const path = url.pathname.slice('/api'.length).replace(/\/+$/, '')
  check(
    ['/bookmarks', '/zen', '/history', '/passwords', '/devices'].includes(path) ||
      collectionPath(path),
    404,
  )
  if (!did) return { redirect: `/signin?returnTo=${path}` }
  const link = await db.get(keys.link(did))
  if (link && (link.did !== did || link.origin !== origin)) return { redirect: '/settings' }
  return workspaceData(context, did, link)
}

function spaceIssueFor(error: unknown): SpaceIssue {
  if (error instanceof SpaceFailure && error.reason === 'space_not_found') return 'missing'
  if (error instanceof ProviderFailure && error.reason === 'authorization') return 'authorization'
  if (error instanceof UnsupportedFormat) return 'format'
  return 'unavailable'
}

export const summaryBudgetMs = 20_000
type Usage = Pick<SyncStatus, 'bytes' | 'collections' | 'spaceIssue'>

async function usageFor(
  context: RequestContext,
  did: string,
  browser: string,
  link: Link | undefined,
  verified: string | undefined,
  background = false,
): Promise<Usage> {
  const trace = new SummaryTrace()
  try {
    check(!link || verified, 503)
    return await readAccountSpace(
      context,
      did,
      browser,
      link?.secret,
      async (call): Promise<Usage> => {
        const summary = await overviewSummary(call, did, link, trace)
        if (summary) return summary
        // A remote empty listing cannot override evidence of a prior generation.
        const { db } = context
        check(
          !link &&
            (await db.get(keys.existing(did))) !== true &&
            !(await db.get(keys.retainedSpace(did))) &&
            !(await db.get(keys.syncStatus(did))),
          503,
        )
        return { spaceIssue: 'uninitialized' }
      },
      background ? { budgetMs: summaryBudgetMs, queueMs: 2000, trace } : { trace },
    )
  } catch (error) {
    const diagnostic = trace.diagnostic(error)
    const { stage, reason, status, calls } = diagnostic
    const metric = `summary_${stage}_${reason}_${status}_${calls}`
    // Nuxt's development terminal can truncate JSON before the event name.
    if (process.env.NODE_ENV === 'development') console.warn(metric)
    log(diagnostic)
    if (background) context.res.setHeader('Server-Timing', metric)
    return { spaceIssue: spaceIssueFor(error) }
  }
}

export async function workspaceSummary(context: RequestContext) {
  const { db, did, browser, req } = context
  check(did && browser && req.headers['x-account-binding'] === pageBinding(context), 403)
  const link = await db.get(keys.link(did))
  const usage = await usageFor(context, did, browser, link, await trustBinding(context, link), true)
  check((await db.get(keys.browser(browser))) === did, 403)
  return usage
}

export async function settingsPage(
  context: RequestContext,
  path: '/settings' | '/settings/clients' | '/settings/account',
) {
  const { db, did, browser, origin } = context
  const requested = context.req.headers['x-account-binding']
  if (requested !== undefined) check(did && browser && requested === pageBinding(context), 403)
  if (!did || !browser) return { redirect: `/signin?returnTo=${path}` }
  const start = performance.now()
  const link = await db.get(keys.link(did))
  const binding =
    link?.secret && link.origin === origin && link.did === did ? hash(link.secret) : undefined
  const workspace = await workspaceData(context, did, binding ? link : undefined)
  const { lastSuccess, lastFailure, error }: SyncStatus = (await db.get(keys.syncStatus(did))) || {}
  // Keep local device management available without reporting false zeroes.
  const usage = await usageFor(context, did, browser, link, workspace.trustBinding)
  const current = async () => {
    const live = (await db.get(keys.browser(browser))) === did
    if (requested !== undefined) check(live, 403)
    return live
  }
  if (!(await current())) return { redirect: `/signin?returnTo=${path}` }
  const { bytes, collections, spaceIssue } = usage
  const account = { ...workspace, linked: !!binding, status: { collections, spaceIssue } }
  let model: AccountPageData | SettingsData = account
  if (path !== '/settings/account') {
    const devices = await managedDevices(db, did, binding)
    // A login in another tab can replace the session during the Space or device read.
    // Check ownership and consume both one-time notices in the same transaction.
    const notices = await accountTransaction(db, did, async () => {
      if (!(await current())) return
      // The Space deadline also aborts res.signal, but that request can still
      // render local notices. Only client cancellation should roll them back.
      const { signal } = context.req
      signal?.throwIfAborted()
      const welcome =
        path === '/settings' && !!binding && !!(await onboarding(context))?.lastSuccess
      signal?.throwIfAborted()
      if (welcome) await db.del(keys.onboarding(browser))
      const change = await db.consume(keys.settingsNotice(browser))
      signal?.throwIfAborted()
      return { welcome, change }
    })
    if (!notices) return { redirect: `/signin?returnTo=${path}` }
    model = {
      ...account,
      devices,
      ...notices,
      status: {
        lastSuccess,
        lastFailure,
        bytes,
        collections,
        spaceIssue,
        error: error && !syncErrors.includes(error) ? 'unknown' : error,
      },
    } satisfies SettingsData
  }
  const loaded = performance.now()
  const response = Response.json(model)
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
  const bindings = new URLSearchParams(context.body).getAll('binding')
  if (bindings.length) check(bindings.length === 1 && bindings[0] === pageBinding(context), 403)
  await accountTransaction(context.db, did, async () => {
    check((await context.db.get(keys.browser(browser))) === did, 403)
    await clearBrowser(context.db, browser)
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
