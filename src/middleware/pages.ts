import { defineMiddleware } from 'nitro'
import { getCookie, type H3Event } from 'h3'
import { collectionPath, signinTarget } from '../../shared/auth.ts'
import { checkBrowser } from '../account/browser.ts'
import { service, type Service } from '../app/service.ts'
import { hash } from '../core/crypto.ts'
import { keys } from '../core/keys.ts'
import { desktopClient } from '../firefox/identity.ts'
import { admit } from '../http/admission.ts'
import { loadPage, localRequest } from '../http/page-data.ts'

const guides = new Set(['/', '/privacy', '/setup', '/setup/android', '/setup/ios'])
const models = new Set([
  '/signin',
  '/connect',
  '/pair',
  '/settings',
  '/settings/account',
  '/settings/clients',
  '/settings/delete',
  '/settings/recovery',
  '/reset',
  '/bookmarks',
  '/zen',
  '/history',
  '/passwords',
  '/devices',
])
const formPosts = new Set(['/reset', '/settings/delete'])

// Only the public header needs this hint. Keep it lazy for APIs, assets and
// workspace pages. Guides also warm the provider check without waiting for it.
async function navigationSession(event: H3Event, guide?: string) {
  const sid = getCookie(event, '__Host-session')
  if (!sid) return false
  const config = (event.context.service as Service | undefined) ?? (await service())
  const release = admit(config, 'account', event)
  let warming = false
  try {
    const did = await config.db.get(keys.browser(hash(sid)))
    if (did && guide) {
      warming = true
      void checkBrowser(config, did, guide)
        .catch(() => {})
        .finally(release)
    }
    return !!did
  } finally {
    if (!warming) release()
  }
}

function unsupported(allow: string) {
  return new Response(null, { status: 405, headers: { allow } })
}

// Nuxt serializes the rendered URL into its hydration payload. Only retain
// selectors the page actually reads; Firefox and API targets are untouched.
function pageSearch(path: string, params: URLSearchParams) {
  if (path === '/bookmarks' && params.has('demo')) return '?demo'
  if (path !== '/signin') return ''
  const pickers = params.getAll('picker')
  if (pickers.length)
    return (
      '?picker=' + (pickers.length === 1 && /^[\w-]{43}$/.test(pickers[0]) ? pickers[0] : 'invalid')
    )
  return '?returnTo=' + signinTarget(params)
}

export default defineMiddleware(async (event) => {
  const path = event.url.pathname.replace(/\/+$/, '') || '/'
  const pathname = collectionPath(path) ? path : path.toLowerCase()
  const { method } = event.req
  if (method === 'GET') event.context.navigationSession = () => navigationSession(event)
  if (
    method === 'HEAD' &&
    pathname.startsWith('/api/') &&
    (models.has(pathname.slice(4)) || collectionPath(path.slice(4)))
  )
    return unsupported(pathname === '/api/connect' ? 'GET, POST' : 'GET')
  if (pathname.startsWith('/settings/collections/') && !collectionPath(path))
    return new Response(null, { status: 404 })
  const model = models.has(pathname) || collectionPath(path)
  if (!model && !guides.has(pathname) && pathname !== '/pair/supp') return
  const form = formPosts.has(event.url.pathname.replace(/\/$/, ''))
  if (method === 'POST' && form) return
  if (method !== 'GET' && !(method === 'HEAD' && !model))
    return unsupported(form ? 'GET, POST' : model ? 'GET' : 'GET, HEAD')
  const { searchParams } = event.url
  if (
    pathname === '/' &&
    searchParams.get('context') === 'oauth_webchannel_v1' &&
    searchParams.get('client_id') === desktopClient &&
    searchParams.get('service') === 'sync'
  ) {
    // Zen opens the content root. Start a fresh WebChannel exchange on /connect.
    return new Response(null, { status: 303, headers: { location: '/connect' } })
  }
  if (event.url.search) {
    const search = pageSearch(pathname, searchParams)
    if (search !== event.url.search) {
      // Nuxt creates a fresh event from req.url, ignoring changes to event.url.
      // Dispatch the canonical GET/HEAD locally, without a browser redirect.
      const url = new URL(event.req.url)
      url.search = search
      return localRequest(event, url, { method, headers: event.req.headers })
    }
  }
  if (model) {
    if (pathname === '/bookmarks' && searchParams.has('demo')) return
    const query = pathname === '/signin' ? event.url.search || '?returnTo=/settings' : ''
    return loadPage(event, `/api${pathname}${query}`)
  }
  if (guides.has(pathname) && method === 'GET') {
    const session = navigationSession(event, pathname).catch(() => false)
    event.context.navigationSession = () => session
  }
})
