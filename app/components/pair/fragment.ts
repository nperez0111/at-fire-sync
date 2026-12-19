type Channel = { id: string; key: string }

// Only the client bootstrap writes this slot. Never put it on the Nuxt app,
// in the payload, in history state or on a browser global.
let pending: Channel | undefined
let expiry: ReturnType<typeof setTimeout> | undefined

function discard() {
  clearTimeout(expiry)
  pending = undefined
}

type Browser = {
  location: Pick<Location, 'pathname' | 'search' | 'hash'>
  history: Pick<History, 'replaceState'>
  addEventListener: EventTarget['addEventListener']
}

export function capturePairing(browser: Browser) {
  const { pathname, search, hash } = browser.location
  const path = pathname.toLowerCase().replace(/\/+$/, '')
  if (!hash || (path !== '/pair' && path !== '/pair/supp' && path !== '/signin')) return
  const params = new URLSearchParams(hash.slice(1))
  // Browsers inherit the QR fragment across the signed-out /pair redirect.
  // Preserve ordinary sign-in anchors; only the phone can claim a channel.
  if (path === '/signin' && !params.has('channel_id') && !params.has('channel_key')) return
  browser.history.replaceState(null, '', pathname + search)
  if (path !== '/pair/supp') return

  const id = params.get('channel_id')
  const key = params.get('channel_key')
  if (!id || !key) return
  pending = { id, key }
  // Also cover a failed hydration or a page hidden before the screen mounts.
  browser.addEventListener('pagehide', discard, { once: true })
  expiry = setTimeout(discard, 120_000)
}

export function takePairing() {
  const channel = pending
  discard()
  return channel
}
