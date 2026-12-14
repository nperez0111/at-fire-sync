import { defineHandler, type H3Event } from 'nitro'
import { getCookie } from 'h3'
import { check, hash, pagePolicy, type Context } from '../core/shared.ts'
import { service, type Service } from './service.ts'
import { ProtocolReply, readBody } from './protocol.ts'
import { failureResponse } from './errors.tsx'
import { log } from '../core/log.ts'
import { checkBrowser, renewBrowser } from '../oauth/redirect.ts'

export type RequestContext = Context & Service & { res: ProtocolReply }
type Endpoint = (context: RequestContext, event: H3Event) => unknown

export function handler(run: Endpoint, storage = false) {
  return defineHandler(async (event) => {
    const config = (event.context.service as Service | undefined) ?? (await service())
    const started = Date.now()
    const { db } = config
    const { req } = event
    // H3 normalizes event.url for matching. Hawk signs the original encoded target.
    const url = new URL(req.url)
    let response: Response
    try {
      if (storage && req.method !== 'GET' && req.method !== 'HEAD')
        check(req.headers.get('authorization')?.startsWith('Hawk '), 401)
      const sid = getCookie(event, '__Host-session')
      const browser = hash(sid || '')
      if (sid && req.method === 'GET') {
        if (/^\/(settings(\/.*)?|connect|pair|reset)$/.test(url.pathname))
          await renewBrowser(event, config, sid)
        else if (['/', '/setup', '/privacy'].includes(url.pathname))
          void checkBrowser(config, sid, url.pathname).catch(() => {})
      }
      const sessionMs = Date.now() - started
      const res = new ProtocolReply()
      const body = await readBody(req, storage)
      const result = await run(
        {
          ...config,
          browser,
          did: db.get('browser:' + browser),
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
      if (
        req.method === 'GET' &&
        ['/settings', '/settings/clients'].includes(url.pathname) &&
        db.get('browser:' + browser)
      ) {
        const duration = Date.now() - started
        response.headers.set(
          'server-timing',
          `session;dur=${sessionMs}, dashboard;dur=${duration - sessionMs}`,
        )
        log({ event: 'dashboard', session_ms: sessionMs, duration_ms: duration })
      }
    } catch (error) {
      response = failureResponse(error, event)
    }
    const { headers } = response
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
        duration_ms: Date.now() - started,
      })
    return response
  })
}

export const storageHandler = (run: Endpoint) => handler(run, true)
