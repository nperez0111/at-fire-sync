import type { RouteLocationNormalized, Router } from 'vue-router'
import type { SettingsData, WorkspaceData } from '../../shared/settings'

type Endpoint = '/api/settings' | '/api/bookmarks' | '/api/zen'
type Limited = { retryAfter: number }

function endpoint(route: RouteLocationNormalized): Endpoint | undefined {
  const path = route.path.toLowerCase().replace(/\/+$/, '')
  if (path === '/settings') return '/api/settings'
  if (path === '/bookmarks' && !Object.hasOwn(route.query, 'demo')) return '/api/bookmarks'
  if (path === '/zen') return '/api/zen'
}

function loadDocument(path: string) {
  if (!/^\/(?![\\/])/.test(path)) return false
  if (location.pathname + location.search + location.hash === path) {
    // History traversal already changed the address. Aborting the guard would
    // make the router traverse back again, racing the reload.
    location.reload()
    return new Promise<never>(() => {})
  }
  location.assign(path)
  return false
}

// Only populated in the browser. Each navigation (including Back) has its own
// route object; never attach the model to history, route metadata or a URL.
const arrivals = new WeakMap<RouteLocationNormalized, WorkspaceData | Limited>()

export function guardWorkspacePages(
  router: Router,
  { did, binding }: WorkspaceData,
  fallback: (path: string) => false | Promise<never> = loadDocument,
) {
  let pending: AbortController | undefined
  let outdated = false
  router.beforeEach(() => {
    pending?.abort()
  })
  router.beforeResolve(async (to, from) => {
    const path = endpoint(to)
    const previous = endpoint(from)
    if (!path || !previous) return fallback(to.fullPath)
    // Folder history and Bookmarks ↔ Zen use the mounted library's live checks.
    if (path === previous || (previous !== '/api/settings' && path !== '/api/settings')) return
    // Nuxt registers its reload guard after ours on a manifest update. Let the
    // new document consume one-time notices instead of fetching them twice.
    if (outdated || !did || !binding) return fallback(to.fullPath)

    const request = new AbortController()
    pending = request
    try {
      const response = await fetch(path, {
        // Overview consumes one-time notices. Check the original session first.
        headers: path === '/api/settings' ? { 'x-account-binding': binding } : undefined,
        cache: 'no-store',
        redirect: 'error',
        signal: request.signal,
      })
      if (request.signal.aborted) return
      if (response.redirected) throw new Error()
      // The document uses the same account budget. Commit the destination
      // without its account UI and let the user retry after the server delay.
      if (response.status === 429) {
        const delay = Number(response.headers.get('retry-after'))
        arrivals.set(to, { retryAfter: Number.isSafeInteger(delay) && delay > 0 ? delay : 10 })
        return
      }
      if (!response.ok) throw new Error()
      const model = await response.json()
      if (request.signal.aborted) return
      if (
        model.did !== did ||
        model.binding !== binding ||
        'redirect' in model ||
        'retryAfter' in model ||
        typeof model.name !== 'string' ||
        (path === '/api/settings' &&
          (!Array.isArray(model.devices) ||
            !model.status ||
            typeof model.status !== 'object' ||
            typeof model.linked !== 'boolean' ||
            typeof model.welcome !== 'boolean'))
      )
        throw new Error()
      arrivals.set(to, model)
    } catch {
      if (!request.signal.aborted) return fallback(to.fullPath)
    } finally {
      if (pending === request) pending = undefined
    }
  })
  return () => {
    outdated = true
  }
}

export function useWorkspacePage(path: '/api/settings'): Promise<SettingsData | Limited>
export function useWorkspacePage(path: Endpoint): Promise<WorkspaceData | Limited>
export async function useWorkspacePage(path: Endpoint): Promise<WorkspaceData | Limited> {
  if (import.meta.server) return usePageData<WorkspaceData>(path)
  const router = useRouter()
  const app = useNuxtApp()
  if (app.isHydrating) {
    const account = await usePageData<WorkspaceData>(path)
    const markOutdated = guardWorkspacePages(router, account)
    app.hook('app:manifest:update', markOutdated)
    return account
  }
  const route = router.currentRoute.value
  const account = arrivals.get(route)
  if (!account || endpoint(route) !== path) throw createError({ status: 500 })
  arrivals.delete(route)
  return account
}
