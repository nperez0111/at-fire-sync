// Only an ordinary workspace link activation can request focus. Keep the
// request in memory for client navigation; hand it off on document exit.
const storageKey = 'at-fire:section-focus'
const lifetime = 15_000
let pending: { href: string; source: Element | null; cancel: () => void } | undefined

export function requestSectionFocus(href?: string) {
  pending?.cancel()
  if (!href) return
  const timer = window.setTimeout(cancel, lifetime)
  function cancel() {
    window.clearTimeout(timer)
    window.removeEventListener('popstate', cancel)
    window.removeEventListener('pagehide', handoff)
    document.removeEventListener('focusin', cancel)
    pending = undefined
  }
  function handoff() {
    cancel()
    try {
      sessionStorage.setItem(storageKey, `${Date.now()}:${href}`)
    } catch {
      // Storage may be disabled. Leave native document focus alone.
    }
  }
  pending = { href, source: document.activeElement, cancel }
  window.addEventListener('popstate', cancel)
  window.addEventListener('pagehide', handoff)
  document.addEventListener('focusin', cancel)
}

function documentDestination() {
  try {
    const marker = sessionStorage.getItem(storageKey)
    if (!marker) return
    sessionStorage.removeItem(storageKey)
    const navigation = performance.getEntriesByType('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined
    const [time, href] = marker.split(':')
    if (
      navigation?.type === 'navigate' &&
      Date.now() - Number(time) < lifetime &&
      location.pathname === href
    )
      return href
  } catch {
    // A missing handoff is an ordinary page load.
  }
}

export function focusSection(main: Pick<HTMLElement, 'focus'>, path: string) {
  const request = pending
  request?.cancel()
  const href = request?.href ?? documentDestination()
  if (!href || href !== path || location.hash || location.search) return
  if (document.activeElement === document.body || document.activeElement === request?.source)
    main.focus({ preventScroll: true })
}
