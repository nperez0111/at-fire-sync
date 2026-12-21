import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { createApp } from 'vue'
import FAQ from './FAQ.vue'
import '../../assets/css/base.css'

test('FAQ landing keeps the heading and focus cue visible after content above shrinks', async () => {
  const initial = { width: innerWidth, height: innerHeight }
  const viewport = document.createElement('div')
  viewport.style.cssText = 'width:320px;height:520px;overflow:auto;overflow-anchor:none'
  const above = document.createElement('div')
  above.style.height = '800px'
  const root = document.createElement('div')
  viewport.append(above, root)
  document.body.append(viewport)
  const app = createApp(FAQ)
  app.mount(root)
  try {
    await page.viewport(320, 520)
    const section = root.querySelector<HTMLElement>('#faq')!
    const heading = root.querySelector('h2')!
    section.focus()
    section.scrollIntoView({ block: 'start' })
    above.style.height = '710px'
    const bounds = viewport.getBoundingClientRect()
    const title = heading.getBoundingClientRect()
    expect(section).toHaveFocus()
    expect(getComputedStyle(section).outlineStyle).toBe('none')
    expect(getComputedStyle(heading).outlineStyle).toBe('solid')
    expect(title.top - bounds.top).toBeGreaterThanOrEqual(7)
    expect(bounds.bottom - title.bottom).toBeGreaterThanOrEqual(7)
  } finally {
    app.unmount()
    viewport.remove()
    await page.viewport(initial.width, initial.height)
  }
})

test('FAQ questions toggle from the keyboard without moving focus', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(FAQ)
  app.mount(root)
  try {
    const question = root.querySelector('summary')!
    const answer = root.querySelector('details p')!
    question.focus()
    await userEvent.keyboard('{Enter}')
    expect(answer).toBeVisible()
    expect(question).toHaveFocus()
    await userEvent.keyboard(' ')
    expect(answer).not.toBeVisible()
    expect(question).toHaveFocus()
  } finally {
    app.unmount()
    root.remove()
  }
})
