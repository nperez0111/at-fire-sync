import { expect, onTestFinished, test, vi } from 'vitest'
import { focusSection, requestSectionFocus } from './section-focus.ts'

function workspace(type = 'navigate') {
  const body = {}
  const browser = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
  const page = Object.assign(new EventTarget(), { body, activeElement: body })
  const url = { pathname: '/history', hash: '', search: '' }
  const storage = new Map<string, string>()
  vi.stubGlobal('window', browser)
  vi.stubGlobal('document', page)
  vi.stubGlobal('location', url)
  vi.stubGlobal('performance', { getEntriesByType: () => [{ type }] })
  vi.stubGlobal('sessionStorage', {
    getItem: storage.get.bind(storage),
    setItem: storage.set.bind(storage),
    removeItem: storage.delete.bind(storage),
  })
  onTestFinished(() => {
    requestSectionFocus()
    vi.unstubAllGlobals()
  })
  const focus = vi.fn()
  const enter = () => focusSection({ focus }, url.pathname)
  const leave = () => browser.dispatchEvent(new Event('pagehide'))
  return { page, browser, enter, leave, focus, url }
}

test('a document handoff focuses main once, without scrolling or focusing on initial load', () => {
  const { enter, leave, focus } = workspace()
  enter()
  expect(focus).not.toHaveBeenCalled()
  requestSectionFocus('/history')
  leave()
  enter()
  enter()
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
})

test.each(['back_forward', 'reload'])('ignores a handoff on %s', (type) => {
  const { enter, leave, focus } = workspace(type)
  requestSectionFocus('/history')
  leave()
  enter()
  expect(focus).not.toHaveBeenCalled()
})

test('client navigation respects focus changes, traversal, anchors and filters', () => {
  const { enter, page, browser, focus, url } = workspace()
  requestSectionFocus('/history')
  page.dispatchEvent(new Event('focusin'))
  enter()
  requestSectionFocus('/history')
  browser.dispatchEvent(new Event('popstate'))
  enter()
  requestSectionFocus('/history')
  url.hash = '#entry'
  enter()
  url.hash = ''
  requestSectionFocus('/history')
  url.search = '?page=2'
  enter()
  url.search = ''
  requestSectionFocus('/history')
  page.activeElement = {}
  enter()
  expect(focus).not.toHaveBeenCalled()
  requestSectionFocus('/history')
  enter()
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
})
