import type { Router } from 'vue-router'

// Use the requested path, since dynamic inspector URLs don't have preview cards.
export function workspaceSection(path: string) {
  return workspaceLocation(path)?.section
}

export function workspaceLocation(path: string) {
  const route = path.toLowerCase().replace(/\/+$/, '')
  if (route === '/settings/clients')
    return { section: '/settings/account', current: 'location', title: 'Device access' } as const
  if (/^\/settings\/collections\/[^/]+$/.test(route))
    return {
      section: '/settings/account',
      current: 'location',
      title: 'Collection inspector',
    } as const
  if (
    [
      '/settings',
      '/settings/account',
      '/bookmarks',
      '/zen',
      '/history',
      '/passwords',
      '/devices',
    ].includes(route)
  )
    return { section: route, current: 'page' } as const
}

// Claim ordinary clicks only. A newer click cancels an older fallback,
// even when the new destination stays inside the mounted library.
export function workspaceNavigation() {
  let navigation = 0
  return (event: MouseEvent, href: string) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    const attempt = ++navigation
    return async (router: Router) => {
      event.preventDefault()
      const link = event.currentTarget as HTMLAnchorElement
      try {
        await router.push(href)
      } catch {
        if (attempt === navigation && link.isConnected) window.location.assign(href)
      }
    }
  }
}
