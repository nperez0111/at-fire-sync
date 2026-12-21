import { expect, onTestFinished, test, vi } from 'vitest'
import { h, nextTick, type Component } from 'vue'
import { mountBrowser, viewport, visit } from '../../../test/support/mount-browser'
import { poll } from '../../../test/support/poll'
import Guide from './Guide.vue'
import Value from './Value.vue'
import '../../assets/css/base.css'

async function mountGuide(path: string, origin: string, view: Component) {
  await viewport(360, 640)
  visit(path, { position: 1 })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { origin } }))
  const root = mountBrowser(view)
  await nextTick()
  return root
}

test('Back to steps immediately brings the focused step into view on a narrow screen', async () => {
  const root = await mountGuide('/setup', 'https://sync.example.org', {
    render: () => h(Guide, { platform: 'configure' }),
  })
  await viewport(320, 600)
  const step = root.querySelector<HTMLElement>('.steps [aria-current="step"]')!
  const back = root.querySelector<HTMLButtonElement>('.back-to-steps')!
  back.scrollIntoView({ block: 'end', behavior: 'instant' })
  back.focus()
  expect(step.getBoundingClientRect().bottom).toBeLessThan(0)
  back.click()
  expect(step).toHaveFocus()
  expect(step.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
  expect(step.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight)
})

test('QR pairing keeps the site header visible and focuses the heading', async () => {
  const root = await mountGuide('/setup', 'https://sync.example.org', {
    render: () => [h('header', { style: { height: '64px' } }), h(Guide, { platform: 'configure' })],
  })
  const link = root.querySelector<HTMLAnchorElement>('.guide-title a')!
  link.focus()
  link.click()
  await poll(() => {
    expect(root.querySelector('#add-title')!).toHaveFocus()
    expect(root.querySelector('header')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    expect(link).toHaveAttribute('aria-current', 'location')
  })
})

test('Next reveals the heading, Back keeps the address in place, and repeated help links refocus', async () => {
  const origin = 'https://at-fire-sync.example.com'
  const root = await mountGuide('/setup/ios', origin, {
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
    expect(root.querySelector('.devices [aria-current="page"]')).toHaveTextContent('iPhone / iPad')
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
  // Focus can precede the frame that installs the image load listeners.
  await new Promise(requestAnimationFrame)
  image.height += 180
  image.dispatchEvent(new Event('load'))
  expect(Math.abs(address.getBoundingClientRect().top - top)).toBeLessThan(2)
  const help = root.querySelector<HTMLAnchorElement>('aside a[href="#ios"]')!
  help.closest('details')!.open = true
  for (let attempt = 0; attempt < 2; attempt++) {
    help.focus()
    help.scrollIntoView()
    help.click()
    await poll(() => {
      expect(location.hash).toBe('#ios')
      expect(first).toHaveFocus()
      expect(first.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    })
  }
})
