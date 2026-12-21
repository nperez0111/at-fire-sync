import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h, nextTick } from 'vue'
import '../assets/css/base.css'
import Timeline from './history/Timeline.vue'
import Browser from './passwords/Browser.vue'
import { readLogin } from '../../src/client/passwords'

test('local search hints fit at 320px and retain their accessible scope', async () => {
  const { innerWidth, innerHeight } = window
  const root = document.createElement('div')
  document.body.append(root)
  const login = readLogin('a', {
    id: 'a',
    hostname: 'https://a.example',
    username: 'fixture',
    password: 'fixture',
  })!
  const app = createApp(() => [
    h(Timeline, {
      first: {
        records: [
          {
            id: 'a',
            value: {
              id: 'a',
              title: 'A long page title with enough words to wrap across multiple lines on mobile',
              histUri: `https://a.example/${'path'.repeat(30)}`,
              visits: [{ date: Date.now() * 1000, type: 1 }],
            },
          },
        ],
      },
      page: async () => ({ records: [] }),
      signal: new AbortController().signal,
    }),
    h(Browser, { logins: [login], skipped: 1, save: async () => {} }),
  ])
  try {
    await page.viewport(320, 520)
    app.mount(root)
    const inputs = root.querySelectorAll<HTMLInputElement>('input[type=search]')
    expect(inputs).toHaveLength(2)
    expect(inputs[0].getAttribute('aria-label')).toMatch(/title.*site.*URL/)
    expect(inputs[1].getAttribute('aria-label')).toMatch(/site.*username/)
    for (const input of inputs) {
      const style = getComputedStyle(input)
      const hint = document.createElement('span')
      hint.style.font = style.font
      hint.style.whiteSpace = 'nowrap'
      hint.textContent = input.placeholder
      root.append(hint)
      const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
      expect(hint.offsetWidth).toBeLessThan(input.clientWidth - padding)
      hint.remove()
    }
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
    const date = root.querySelector('.timeline .date')!.getBoundingClientRect()
    const repeats = root.querySelector('.timeline .unique')!.getBoundingClientRect()
    expect(date.top).toBe(repeats.top)
    expect(date.top - inputs[0].getBoundingClientRect().bottom).toBeGreaterThanOrEqual(10)
    expect(Math.min(date.height, repeats.height)).toBeGreaterThanOrEqual(44)
    const visit = root.querySelector('.timeline li')!
    const link = visit.querySelector('a')!
    expect(link.clientWidth).toBeGreaterThan(visit.clientWidth * 0.8)
    for (const text of link.querySelectorAll('bdi, small')) {
      expect(text.clientHeight).toBeGreaterThan(parseFloat(getComputedStyle(text).lineHeight))
    }
    expect(visit.querySelector('button')!.clientWidth).toBeGreaterThanOrEqual(44)
    expect(getComputedStyle(root.querySelector('.timeline .tools')!).position).not.toBe('sticky')
    await page.viewport(360, 740)
    const checkbox = root.querySelector<HTMLInputElement>('.unique input')!
    expect(root.querySelectorAll('.unique input, .unique svg')).toHaveLength(1)
    expect(getComputedStyle(checkbox).appearance).toBe('none')
    checkbox.click()
    await nextTick()
    expect(getComputedStyle(checkbox, '::before').content).not.toBe('none')
    const field = root.querySelector('.date input')!.getBoundingClientRect()
    const control = root.querySelector('.date')!.getBoundingClientRect()
    expect(control.height).toBeGreaterThanOrEqual(48)
    expect(field.top - control.top).toBeCloseTo(control.bottom - field.bottom, 0)
    expect(getComputedStyle(root.querySelector('.date')!, '::before').content).toBe('none')
    await page.viewport(390, 740)
    inputs[1].focus()
    inputs[1].value = 'absent'
    inputs[1].dispatchEvent(new Event('input'))
    await nextTick()
    const notice = root.querySelector('.vault .skipped')!
    expect(root.querySelector('.vault [role=status]')?.textContent?.trim()).toBe('0 matches')
    expect(notice.textContent).toContain('1 synced record is unavailable and excluded from search.')
    expect(notice.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      root.querySelector('.vault .tools')!.getBoundingClientRect().bottom,
    )
    expect(root.querySelector('.vault .empty')?.textContent).toContain('No matching logins')
  } finally {
    app.unmount()
    root.remove()
    await page.viewport(innerWidth, innerHeight)
  }
})
