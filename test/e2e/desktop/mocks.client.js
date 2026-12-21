// Installed as a Nuxt client plugin only in the offline desktop image.
import { defineNuxtPlugin, onNuxtReady } from '#app'

export default defineNuxtPlugin((app) => {
  app.hook('app:beforeMount', () => {
    if (location.pathname !== '/pair/supp' && location.pathname !== '/signin') return
    const route = app.$router.currentRoute.value
    const expected =
      location.pathname === '/pair/supp' ? '/pair/supp?state=fixture' : '/signin' + location.search
    const clean = !location.hash && !route.hash && route.fullPath === expected
    document.documentElement.dataset.cleanPairRoute = String(clean)
  })
  // Async pages can still be hydrating when the root component mounts.
  onNuxtReady(() => {
    document.documentElement.dataset.desktopReady = 'true'
  })
  if (location.hostname !== '127.0.0.1') return

  // Simulate two PRF credentials. Prefer the newest one on the second profile.
  PublicKeyCredential.getClientCapabilities = async () => ({ 'extension:prf': true })
  navigator.credentials.create = async ({ publicKey }) => ({
    rawId: new Uint8Array([1 + publicKey.excludeCredentials.length]).buffer,
    getClientExtensionResults: () => ({}),
  })
  navigator.credentials.get = async ({ publicKey }) => {
    const id = btoa(String.fromCharCode(...publicKey.allowCredentials.at(-1).id)).replace(/=/g, '')
    const prf = publicKey.extensions.prf
    const input = prf.eval || prf.evalByCredential[id]
    return {
      id,
      getClientExtensionResults: () => ({
        prf: { results: { first: input.first.slice().buffer } },
      }),
    }
  }

  let attempts = 0
  const fetch = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
    if (url.origin !== 'https://public.api.bsky.app') return fetch(input, init)
    if (
      url.pathname !== '/xrpc/app.bsky.actor.searchActorsTypeahead' ||
      url.searchParams.get('q') !== 'alice' ||
      !attempts++
    )
      return Promise.resolve(new Response(null, { status: 503 }))
    return Promise.resolve(
      Response.json({
        actors: [{ handle: 'alice.example.org', did: 'did:plc:abcdefghijklmnopqrstuvwx' }],
      }),
    )
  }
})
