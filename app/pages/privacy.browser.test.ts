import { expect, test } from 'vitest'
import { createApp } from 'vue'
import Privacy from './privacy.vue'
import '../assets/css/base.css'

test('Privacy links to focusable topics and keeps existing section targets', () => {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(Privacy)
  try {
    app.mount(root)
    expect(root.querySelector('#deletion + p a')).toHaveAttribute('href', '/settings/account#reset')
    const summary = root.querySelector<HTMLElement>('summary#topics')!
    const surface = getComputedStyle(summary.parentElement!)
    expect(parseFloat(surface.marginTop)).toBeGreaterThanOrEqual(16)
    expect(surface.borderTopWidth).toBe('1px')
    expect(surface.backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
    expect(getComputedStyle(summary).display).toBe('grid')
    expect(getComputedStyle(summary).alignItems).toBe('center')
    expect(getComputedStyle(summary).listStyleType).toBe('none')
    summary.focus()
    expect(summary).toHaveFocus()
    summary.click()
    expect(root.querySelector('details')?.open).toBe(true)
    const returns = root.querySelectorAll<HTMLAnchorElement>('a.back')
    expect(returns.length).toBeGreaterThan(2)
    for (const link of returns) expect(root.querySelector(link.hash)).toBe(summary)
    const topics = root.querySelector('nav[aria-label="Privacy topics"]')!
    for (const link of topics.querySelectorAll('a')) {
      const target = root.querySelector<HTMLElement>(link.hash)!
      target.focus()
      expect(target).toHaveFocus()
    }
    for (const heading of root.querySelectorAll('h2')) {
      expect(topics.querySelector(`a[href="#${heading.id}"]`)).toBeVisible()
    }
    for (const id of ['identity', 'storage', 'key', 'unlocking', 'disconnecting', 'deletion']) {
      const heading = root.querySelector<HTMLElement>(`h2#${id}`)!
      heading.focus()
      expect(heading).toHaveFocus()
    }
  } finally {
    app.unmount()
    root.remove()
  }
})
