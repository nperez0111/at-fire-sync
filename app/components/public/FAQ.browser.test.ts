import { expect, test } from 'vitest'
import { userEvent } from 'vitest/browser'
import { h } from 'vue'
import { mountBrowser, viewport } from '../../../test/support/mount-browser'
import FAQ from './FAQ.vue'
import '../../assets/css/base.css'

test('FAQ landing keeps the heading and focus cue visible after content above shrinks', async () => {
  const scroller = mountBrowser(() => h('div', [h(FAQ)]))
  scroller.style.cssText = 'width:320px;height:520px;overflow:auto;overflow-anchor:none'
  const above = document.createElement('div')
  above.style.height = '800px'
  scroller.prepend(above)
  await viewport(320, 520)
  const section = scroller.querySelector<HTMLElement>('#faq')!
  const heading = scroller.querySelector('h2')!
  section.focus()
  section.scrollIntoView({ block: 'start' })
  above.style.height = '710px'
  const bounds = scroller.getBoundingClientRect()
  const title = heading.getBoundingClientRect()
  expect(section).toHaveFocus()
  expect(getComputedStyle(section).outlineStyle).toBe('none')
  expect(getComputedStyle(heading).outlineStyle).toBe('solid')
  expect(title.top - bounds.top).toBeGreaterThanOrEqual(7)
  expect(bounds.bottom - title.bottom).toBeGreaterThanOrEqual(7)
})

test('FAQ questions toggle from the keyboard without moving focus', async () => {
  const root = mountBrowser(FAQ)
  const question = root.querySelector('summary')!
  const answer = root.querySelector('details p')!
  question.focus()
  await userEvent.keyboard('{Enter}')
  expect(answer).toBeVisible()
  expect(question).toHaveFocus()
  await userEvent.keyboard(' ')
  expect(answer).not.toBeVisible()
  expect(question).toHaveFocus()
})
