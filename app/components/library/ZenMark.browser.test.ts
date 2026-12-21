import { expect, test } from 'vitest'
import { createApp } from 'vue'
import ZenMark from './ZenMark.vue'

test('Zen space marks stay text-only', () => {
  for (const [icon, label] of [
    ['🚀', '🚀'],
    ['', 'A'],
    ['DATA:image/png;base64,AAAA', 'A'],
    ['data:image/x', 'A'],
  ] as const) {
    const root = document.createElement('div')
    const app = createApp(ZenMark, { icon, fallback: 'A' })
    app.mount(root)
    expect(root.textContent).toBe(label)
    expect(root.querySelector('img')).toBeNull()
    app.unmount()
  }
})

test('Zen tabs display embedded SVG favicons', async () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path d="M0 0H32V32Z" fill="white"/></svg>'
  const icon = `data:image/svg+xml;base64,${btoa(svg)}`
  const root = document.createElement('div')
  const app = createApp(ZenMark, { tab: true, icon, fallback: 'A' })
  app.mount(root)
  const image = root.querySelector('img')!
  expect(image.src).toBe(icon)
  await image.decode()
  expect(image.naturalWidth).toBe(32)
  app.unmount()
})

test('Zen tabs fall back for remote, oversized, or broken icons', async () => {
  for (const icon of [
    'https://example.org/favicon.ico',
    `data:image/png;base64,${'A'.repeat(65536)}`,
    'data:image/png;base64,AAAA',
  ]) {
    const root = document.createElement('div')
    const app = createApp(ZenMark, { tab: true, icon, fallback: 'A' })
    app.mount(root)
    if (icon.endsWith(',AAAA')) await expect.poll(() => root.textContent).toBe('A')
    expect(root.querySelector('img')).toBeNull()
    expect(root.textContent).toBe('A')
    app.unmount()
  }
})
