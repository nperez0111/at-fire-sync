import { defineHandler, type H3Event } from 'nitro'
import { getCookie } from 'h3'
import { check } from '../core/validation.ts'
import { hash } from '../core/crypto.ts'
import { pagePolicy } from './render.ts'
import type { Context, RequestContext } from './context.ts'
import { service, type Service } from '../app/service.ts'
import { ProtocolReply, readBody } from './protocol.ts'
import { failureResponse } from './errors.tsx'
import { log } from '../core/log.ts'
import { checkBrowser, renewBrowser } from '../account/browser.ts'

type Endpoint = (context: RequestContext, event: H3Event) => unknown

type Policy = { browser?: 'renew' | 'background'; storage?: boolean }

export function handler(run: Endpoint, { browser: sessionPolicy, storage = false }: Policy = {}) {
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
    // H3 normalizes event.url for matching. Hawk signs the original encoded target.
    const url = new URL(req.url)
    let response: Response
    try {
      const config = (event.context.service as Service | undefined) ?? (await service())
      const { db } = config
      advance('session')
      if (storage && req.method !== 'GET' && req.method !== 'HEAD')
        check(req.headers.get('authorization')?.startsWith('Hawk '), 401)
      const sid = getCookie(event, '__Host-session')
      const browser = hash(sid || '')
      if (sid && req.method === 'GET') {
        if (sessionPolicy === 'renew') await renewBrowser(event, config, sid, timings)
        else if (sessionPolicy === 'background')
          void checkBrowser(config, sid, url.pathname).catch(() => {})
      }
      const did = sid ? db.get('browser:' + browser) : undefined
      advance('body')
      const res = new ProtocolReply()
      const body = await readBody(req, storage)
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
          },
          body,
        },
        event,
      )
      response = result instanceof Response ? result : res.response(result)
    } catch (error) {
      advance('error')
      response = failureResponse(error, event)
    }
    advance('done')
    const total = previous - started
    if (timings.render !== undefined) {
      stages.dashboard = stages.handler
      delete stages.handler
      log({
        event: 'dashboard',
        session_ms: Math.round(stages.session),
        duration_ms: Math.round(total),
        restore_ms: Math.round(timings.restore ?? 0),
        data_ms: Math.round(timings.data ?? 0),
        render_ms: Math.round(timings.render),
      })
    }
    const { headers } = response
    headers.append(
      'server-timing',
      Object.entries({ ...stages, ...timings, total })
        .map(([name, ms]) => `${name};dur=${ms.toFixed(2)}`)
        .join(', '),
    )
    headers.set('cache-control', 'no-store')
    headers.set('referrer-policy', 'same-origin')
    if (!headers.has('content-security-policy')) headers.set('content-security-policy', pagePolicy)
    headers.set('x-content-type-options', 'nosniff')
    headers.set('x-frame-options', 'DENY')
    headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()')
    if (url.pathname !== '/health')
      log({
        event: 'request',
        area: storage ? 'storage' : 'account',
        status: response.status,
        duration_ms: Math.round(total),
      })
    return response
  })
}

export const storageHandler = (run: Endpoint) => handler(run, { storage: true })
