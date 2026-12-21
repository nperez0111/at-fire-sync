import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h, nextTick } from 'vue'
import { poll } from '../../../test/support/poll'
import Guide from './Guide.vue'
import Value from './Value.vue'
import '../../assets/css/base.css'

test('QR pairing keeps the site header visible and focuses the heading', async () => {
  const initial = {
    href: location.href,
    state: history.state,
    width: innerWidth,
    height: innerHeight,
  }
  const root = document.createElement('div')
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { origin: 'https://sync.example.org' } }))
  const app = createApp({
    render: () => [
      h('header', { style: { height: '64px' } }),
      h(Guide, { platform: 'configure' }),
    ],
  })
  try {
    await page.viewport(360, 640)
    history.replaceState({ position: 1 }, '', '/setup')
    document.body.append(root)
    app.mount(root)
    await nextTick()
    const link = root.querySelector<HTMLAnchorElement>('.guide-title a')!
    link.focus()
    link.click()
    await poll(() => {
      expect(root.querySelector('#add-title')!).toHaveFocus()
      expect(root.querySelector('header')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
      expect(link).toHaveAttribute('aria-current', 'location')
    })
  } finally {
    app.unmount()
    root.remove()
    history.replaceState(initial.state, '', initial.href)
    vi.unstubAllGlobals()
    await page.viewport(initial.width, initial.height)
  }
})

test('Next reveals the heading, Back keeps the address in place, and repeated help links refocus', async () => {
  const initial = {
    href: location.href,
    state: history.state,
    width: innerWidth,
    height: innerHeight,
  }
  const root = document.createElement('div')
  const origin = 'https://at-fire-sync.example.com'
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { origin } }))
  const app = createApp({
    render: () =>
      h(
        Guide,
        { platform: 'ios' },
        {
          default: () => [
            h('img', { alt: '', width: 200, height: 1400, style: { display: 'block' } }),
            h(Value, { id: 'ios-account', text: origin, address: true }),
          ],
        },
      ),
  })
  try {
    await page.viewport(360, 640)
    history.replaceState({ position: 1 }, '', '/setup/ios')
    document.body.append(root)
    app.mount(root)
    await nextTick()
    const first = root.querySelector<HTMLElement>('#ios')!
    const second = root.querySelector<HTMLElement>('#ios-signin')!
    const address = first.querySelector('code')!
    const image = first.querySelector('img')!
    Object.defineProperty(image, 'complete', { value: false })
    const next = first.querySelector<HTMLAnchorElement>('.af-action')!
    next.scrollIntoView({ block: 'center' })
    const top = address.getBoundingClientRect().top
    expect(top).toBeGreaterThan(0)
    expect(address.textContent).toBe(origin)
    next.click()
    await poll(() => {
      expect(second).toHaveFocus()
      expect(
        root.querySelector('#guide-navigation')!.getBoundingClientRect().top,
      ).toBeGreaterThanOrEqual(0)
      expect(root.querySelector('.devices [aria-current="page"]')).toHaveTextContent(
        'iPhone / iPad',
      )
      const heading = second.querySelector('h2')!.getBoundingClientRect()
      expect(heading.top).toBeGreaterThanOrEqual(0)
      expect(heading.bottom).toBeLessThan(innerHeight)
    })
    history.back()
    await poll(() => {
      expect(first).toHaveFocus()
      expect(Math.abs(address.getBoundingClientRect().top - top)).toBeLessThan(2)
    })
    // Simulate an illustration finishing after the history traversal.
    image.height += 180
    image.dispatchEvent(new Event('load'))
    expect(Math.abs(address.getBoundingClientRect().top - top)).toBeLessThan(2)
    const help = root.querySelector<HTMLAnchorElement>('aside a[href="#ios"]')!
    help.closest('details')!.open = true
    for (let visit = 0; visit < 2; visit++) {
      help.focus()
      help.scrollIntoView()
      help.click()
      await poll(() => {
        expect(location.hash).toBe('#ios')
        expect(first).toHaveFocus()
        expect(first.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
      })
    }
  } finally {
    app.unmount()
    root.remove()
    history.replaceState(initial.state, '', initial.href)
    vi.unstubAllGlobals()
    await page.viewport(initial.width, initial.height)
  }
})
