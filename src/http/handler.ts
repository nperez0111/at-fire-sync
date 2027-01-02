import { defineHandler, type H3Event } from 'nitro'
import { getCookie } from 'h3'
import { AuthFailure, check } from '../core/validation.ts'
import { rawBearer } from '../firefox/mobile.ts'
import { hash } from '../core/crypto.ts'
import { secureHeaders } from './security.ts'
import type { Context, RequestContext } from './context.ts'
import { service, type Service } from '../app/service.ts'
import { ProtocolReply, readBody } from './protocol.ts'
import { failureResponse, recordsReason } from './errors.ts'
import { log, type DeviceOperation } from '../core/log.ts'
import { browserDid, renewBrowser } from '../account/browser.ts'
import { checkCurrent, pageBinding } from '../account/page-binding.ts'
import { admit } from './admission.ts'

type Endpoint = (context: RequestContext, event: H3Event) => unknown

const settingsPath = /^\/api\/settings(?:\/(?:account|clients))?\/*$/i

function accountRoute(path: string) {
  function device(device_operation: DeviceOperation) {
    return { route_group: 'device', device_operation } as const
  }
  switch (path.replace(/\/+$/, '').toLowerCase()) {
    case '/1.0/sync/1.5':
      return { route_group: 'sync_token' } as const
    case '/v1/oauth/token':
      return { route_group: 'oauth_token' } as const
    case '/v1/profile':
      return { route_group: 'profile' } as const
    case '/v1/session/status':
    case '/v1/session/destroy':
    case '/v1/recovery_email/status':
      return { route_group: 'session' } as const
    case '/v1/account/attached_clients':
      return device('attached_clients')
    case '/v1/account/device':
      return device('update')
    case '/v1/account/device/destroy':
      return device('destroy')
    case '/v1/account/device/commands':
      return device('poll')
    case '/v1/account/devices':
      return device('list')
    case '/v1/account/devices/invoke_command':
      return device('invoke')
    case '/v1/account/devices/notify':
      return device('notify')
    default:
      return { route_group: 'other' } as const
  }
}

function accountSuccessGroup(path: string) {
  if (/^\/api\/bookmarks(?:\/|$)/i.test(path)) return 'bookmarks'
  if (settingsPath.test(path)) return 'settings'
  return accountRoute(path).route_group
}

function accountRejection(req: Request, path: string, failure?: AuthFailure) {
  const route = accountRoute(path)
  const stage = failure?.stage ?? 'other'
  if (route.route_group === 'oauth_token')
    return {
      ...route,
      grant_type: failure?.grantType ?? 'unknown',
      rejection_stage: stage,
    } as const
  if (route.route_group === 'device') {
    // requireDevice falls through to Hawk after a raw bearer misses the refresh lookup.
    const missed =
      stage === 'credential' &&
      route.device_operation !== 'attached_clients' &&
      rawBearer.test(req.headers.get('authorization') ?? '')
    return { ...route, rejection_stage: missed ? 'grant_lookup' : stage } as const
  }
  return route
}

type Policy = {
  browser?: 'renew'
  boundPostLimit?: number
  readBudgetMs?: number
  lane?: 'account' | 'storage' | 'login' | 'health'
}

export function handler(
  run: Endpoint,
  { browser: sessionPolicy, lane = 'account', boundPostLimit, readBudgetMs }: Policy = {},
) {
  const storage = lane === 'storage'
  return defineHandler(async (event) => {
    const started = performance.now()
    const timings: NonNullable<Context['timings']> = {}
    let phase = 'init'
    let previous = started
    const stages: Record<string, number> = {}
    function advance(next: string) {
      const now = performance.now()
      stages[phase] = now - previous
      previous = now
      phase = next
    }
    const { req } = event
    // Share the settings metadata budget with the preceding cold session check.
    const settingsRead =
      sessionPolicy === 'renew' && req.method === 'GET' && settingsPath.test(event.url.pathname)
    const duration = readBudgetMs ?? (settingsRead ? 6000 : undefined)
    const budget = duration ? new AbortController() : undefined
    const timer = budget && setTimeout(() => budget.abort(), duration)
    const res = new ProtocolReply(
      budget ? AbortSignal.any([req.signal, budget.signal]) : req.signal,
    )
    // H3 normalizes event.url for matching. Hawk signs the original encoded target.
    const url = new URL(req.url)
    let response: Response
    let reason: ReturnType<typeof recordsReason>
    let authFailure: AuthFailure | undefined
    let release: (() => void) | undefined
    try {
      const config = (event.context.service as Service | undefined) ?? (await service())
      if (lane === 'login') check(req.headers.get('origin') === config.origin, 403)
      if (lane !== 'health') release = admit(config, lane, event)
      advance('session')
      if (storage && req.method !== 'GET' && req.method !== 'HEAD')
        check(req.headers.get('authorization')?.startsWith('Hawk '), 401)
      const sid = lane === 'health' ? undefined : getCookie(event, '__Host-session')
      const browser = hash(sid || '')
      if (sid && req.method === 'GET' && sessionPolicy === 'renew')
        await renewBrowser(event, config, sid, timings, budget && res.signal)
      const did = sid && !storage ? await browserDid(config, browser) : undefined
      advance('body')
      if (boundPostLimit !== undefined) {
        // Authenticate before buffering a larger body. The endpoint rechecks under the DID lock.
        check(req.method === 'POST' && req.headers.get('origin') === config.origin, 403)
        checkCurrent(
          did &&
            req.headers.get('x-account-binding') ===
              pageBinding({ origin: config.origin, browser, did }),
        )
      }
      const body = await readBody(req, storage, boundPostLimit)
      advance('handler')
      const result = await run(
        {
          ...config,
          browser,
          did,
          timings,
          url,
          res,
          req: {
            method: req.method,
            url: url.pathname + url.search,
            headers: Object.fromEntries(req.headers),
            signal: req.signal,
          },
          body,
        },
        event,
      )
      response = result instanceof Response ? result : res.response(result)
    } catch (error) {
      await res.discard()
      advance('error')
      reason = recordsReason(error, event.url.pathname)
      if (error instanceof AuthFailure) authFailure = error
      response = failureResponse(error, event, reason)
      if (response.status === 429 || response.status === 503) {
        const loginLimit = lane === 'login' && (response.status === 429 || !release)
        response.headers.set('retry-after', loginLimit ? '60' : '10')
        if (storage) response.headers.set('x-weave-backoff', '10')
      }
    } finally {
      clearTimeout(timer)
      release?.()
    }
    advance('done')
    const total = previous - started
    const { headers } = response
    headers.append(
      'server-timing',
      Object.entries({ ...stages, ...timings, total })
        .map(([name, ms]) => `${name};dur=${ms.toFixed(2)}`)
        .join(', '),
    )
    secureHeaders(headers)
    if (lane !== 'health') {
      const duration_ms = Math.round(total)
      log({
        event: 'request',
        area: storage ? 'storage' : 'account',
        ...(!storage &&
          response.status === 401 &&
          accountRejection(req, event.url.pathname, authFailure)),
        ...(!storage &&
          response.ok &&
          duration_ms >= 500 && {
            route_group: accountSuccessGroup(event.url.pathname),
            account_init_ms: Math.round(stages.init),
            account_session_ms: Math.round(stages.session),
            account_body_ms: Math.round(stages.body),
            account_handler_ms: Math.round(stages.handler),
          }),
        ...(reason && { reason }),
        status: response.status,
        duration_ms,
      })
    }
    return response
  })
}

export const storageHandler = (run: Endpoint) => handler(run, { lane: 'storage' })
