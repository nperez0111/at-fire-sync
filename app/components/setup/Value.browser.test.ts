import { afterEach, expect, test, vi } from 'vitest'
import { cdp, page } from 'vitest/browser'
import { nextTick } from 'vue'
import { mountBrowser } from '../../../test/support/mount-browser'
import Value from './Value.vue'
import '../../assets/css/base.css'

async function mountValue(text: string, address = false) {
  const root = mountBrowser(Value, { address, text, id: 'value' })
  await nextTick()
  return root.querySelector('button')!
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test('Copy highlights for a mouse and stays neutral on touch-only screens', async () => {
  await mountValue('about:config')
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
    const button = await mountValue(text, address)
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
