import { expect, onTestFinished, test } from 'vitest'
import { createApp } from 'vue'
import ZenMark from './ZenMark.vue'

function mountMark(icon: string, tab = false) {
  const root = document.createElement('div')
  const app = createApp(ZenMark, { tab, icon, fallback: 'A' })
  onTestFinished(() => app.unmount())
  app.mount(root)
  return root
}

test.each([
  ['🚀', '🚀'],
  ['', 'A'],
  ['DATA:image/png;base64,AAAA', 'A'],
  ['data:image/x', 'A'],
])('Zen space marks stay text-only for "%s"', (icon, label) => {
  const root = mountMark(icon)
  expect(root.textContent).toBe(label)
  expect(root.querySelector('img')).toBeNull()
})

test('Zen tabs display embedded SVG favicons', async () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path d="M0 0H32V32Z" fill="white"/></svg>'
  const icon = `data:image/svg+xml;base64,${btoa(svg)}`
  const root = mountMark(icon, true)
  const image = root.querySelector('img')!
  expect(image.src).toBe(icon)
  await image.decode()
  expect(image.naturalWidth).toBe(32)
})

test.each([
  ['remote', 'https://example.org/favicon.ico'],
  ['oversized', `data:image/png;base64,${'A'.repeat(65536)}`],
  ['broken', 'data:image/png;base64,AAAA'],
])('Zen tabs fall back for %s icons', async (kind, icon) => {
  const root = mountMark(icon, true)
  if (kind === 'broken') await expect.poll(() => root.textContent).toBe('A')
  expect(root.querySelector('img')).toBeNull()
  expect(root.textContent).toBe('A')
})
