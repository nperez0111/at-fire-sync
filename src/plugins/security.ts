import { randomBytes } from 'node:crypto'
import { definePlugin } from 'nitro'
import { pagePolicy, secureHeaders } from '../http/security.ts'

export default definePlugin(({ hooks }) => {
  hooks.hook('render:html', (html, { event }) => {
    const nonce = randomBytes(24).toString('base64')
    if (import.meta.dev) {
      // Nuxt's dev manifest still points at source modules. Vite's bundled
      // entry loads the styles itself, including updates during development.
      html.head = html.head.map((chunk) =>
        chunk
          .replace(/<link rel="stylesheet" href="\/_nuxt\/[^"]*"[^>]*>/g, '')
          .replace(
            /\/_nuxt\/@fs\/[^"]*\/nuxt\/dist\/app\/entry\.async\.mjs/g,
            '/_nuxt/assets/entry.js',
          ),
      )
    }
    if (import.meta.dev && process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS) {
      // Nuxt emits the badge as a separate head chunk. Keep its diagnostics
      // channel private and skip the badge on the public preview.
      html.head = html.head.filter(
        (chunk) => !chunk.startsWith('<script>window.__NUXT_DEV_ERROR__='),
      )
    }
    // Only authorize Nuxt's head and bootstrap tags. Never stamp page markup.
    const stamp = (chunk: string) =>
      chunk.replace(/<(script|style)(?=[\s>])/g, `<$1 nonce="${nonce}"`)
    html.head = html.head.map(stamp)
    html.bodyAppend = html.bodyAppend.map(stamp)
    // Vite reads the nonce from this meta element for CSS hot updates.
    if (import.meta.dev) html.head.unshift(`<meta property="csp-nonce" nonce="${nonce}">`)
    event.res.headers.set('content-security-policy', pagePolicy(event.url.pathname, nonce))
    secureHeaders(event.res.headers)
  })

  // Redirects and fallback errors can bypass the Vue renderer entirely.
  hooks.hook('response', (response) => {
    if (response.status >= 300 || response.headers.get('content-type')?.startsWith('text/html'))
      secureHeaders(response.headers)
  })
})
