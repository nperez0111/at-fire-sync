import { afterEach, expect, test, vi } from 'vitest'
import { cdp, page } from 'vitest/browser'
import { createApp, nextTick } from 'vue'
import Value from './Value.vue'
import '../../assets/css/base.css'

const root = document.createElement('div')
let app: ReturnType<typeof createApp>

afterEach(() => {
  app.unmount()
  root.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test('Copy highlights for a mouse and stays neutral on touch-only screens', async () => {
  document.body.append(root)
  app = createApp(Value, { text: 'about:config', id: 'value' })
  app.mount(root)
  await nextTick()
  const button = page.getByRole('button', { name: 'Copy about:config' })
  const background = () => getComputedStyle(button.element()).backgroundColor
  const neutral = background()
  await button.hover()
  expect(background()).not.toBe(neutral)
  const session = cdp()
  try {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    expect(matchMedia('(hover: none)').matches).toBe(true)
    await button.hover()
    expect(background()).toBe(neutral)
  } finally {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
})

for (const address of [true, false]) {
  const label = address ? 'Copy address' : 'Copy'
  test(`${label} confirms only a successful write and keeps its width on fallback`, async () => {
    vi.useFakeTimers()
    const text = address ? 'https://sync.example.org' : 'about:config'
    const write = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(new Error('Denied'))
    document.body.append(root)
    app = createApp(Value, { address, text, id: 'value' })
    app.mount(root)
    await nextTick()
    const button = root.querySelector('button')!
    const width = button.offsetWidth
    button.click()
    await vi.advanceTimersByTimeAsync(0)
    expect(write).toHaveBeenCalledWith(text)
    expect(button).toHaveTextContent('Copied ✓')
    expect(button.offsetWidth).toBe(width)
    await vi.advanceTimersByTimeAsync(2500)
    expect(button.innerText).toBe(label)
    button.click()
    await vi.advanceTimersByTimeAsync(0)
    expect(window.getSelection()?.toString()).toBe(text)
    expect(button.innerText).toBe('Copy selected text')
    expect(button.offsetWidth).toBe(width)
    await vi.advanceTimersByTimeAsync(2500)
    expect(button.innerText).toBe(label)
  })
}
