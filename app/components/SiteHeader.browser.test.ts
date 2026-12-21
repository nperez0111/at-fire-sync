import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createSSRApp, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import SiteHeader from './SiteHeader.vue'
import '../assets/css/base.css'

for (const signedIn of [false, true]) {
  test(`public navigation fits one row including the 404 (signed in: ${signedIn})`, async () => {
    const { innerWidth, innerHeight } = window
    const state = ref(false)
    vi.stubGlobal('useRequestEvent', () => ({
      context: { navigationSession: async () => signedIn },
    }))
    vi.stubGlobal('useState', () => state)
    const root = document.createElement('div')
    document.body.append(root)
    const app = createSSRApp(SiteHeader, { path: '' })
    try {
      root.innerHTML = await renderToString(createSSRApp(SiteHeader, { path: '' }))
      expect(state.value).toBe(signedIn)
      const cta = root.querySelector('.account')
      expect(cta).toHaveTextContent(signedIn ? 'Dashboard' : 'Log in')
      vi.stubGlobal('useRequestEvent', () => undefined)
      app.mount(root)
      expect(root.querySelector('.account')).toBe(cta)
      const links = [...root.querySelectorAll('a')]
      expect(
        links.map((a) => [a.getAttribute('aria-label') || a.textContent?.trim(), a.pathname]),
      ).toEqual([
        ['AT Fire Sync', '/'],
        ['Setup', '/setup'],
        ['Privacy', '/privacy'],
        signedIn ? ['Dashboard', '/settings'] : ['Log in', '/signin'],
      ])
      for (const width of [320, 390, 481, 1024]) {
        await page.viewport(width, 700)
        await document.fonts.ready
        const bounds = links.map((a) => a.getBoundingClientRect())
        expect(
          bounds.every((rect) => rect.top === bounds[0].top && rect.right <= width),
          `${width}px`,
        ).toBe(true)
        expect(root.scrollWidth).toBeLessThanOrEqual(width)
      }
    } finally {
      app.unmount()
      root.remove()
      vi.unstubAllGlobals()
      await page.viewport(innerWidth, innerHeight)
    }
  })
}
