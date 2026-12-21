import { nextTick } from 'vue'
import { mountBrowser, viewport, visit } from '../../../test/support/mount-browser'
import { poll } from '../../../test/support/poll'
import { expect, onTestFinished, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { describeDevice } from '../../../src/client/devices'
import { readTabs } from '../../../src/client/device-tabs'
import { deviceAnchor } from '../../../src/client/device-identity'
import Browser from './Browser.vue'
import '../../assets/css/base.css'

function mount(withTabs = false, did?: string) {
  const devices = [
    { name: 'Work', type: 'desktop', application: 'Zen', os: 'Darwin', version: '1.26b' },
    { name: 'Work', type: 'desktop', application: 'Firefox', os: 'Darwin' },
    { name: 'Firefox on iPhone', type: 'mobile' },
    { name: 'Fennec on Reader', type: 'mobile' },
  ].map((row, i) => ({
    ...describeDevice(row),
    id: `private-${i}`,
    modified: 123,
    session:
      withTabs && i === 0
        ? readTabs('a', {
            id: 'a',
            tabGroups: { g: { name: 'Garden' } },
            tabs: [
              {
                title: 'Reading list',
                urlHistory: ['https://example.org', 'https://previous.example'],
                lastUsed: 200,
                index: 3,
                icon: 'https://icon.example',
              },
              {
                title: 'Seeds',
                urlHistory: ['https://shop.example'],
                pinned: true,
                tabGroupId: 'g',
                index: 1,
                lastUsed: 100,
              },
              { urlHistory: ['javascript:void(0)', 'https://fallback.example'] },
              { urlHistory: ['https://user:pass@example.org'] },
            ],
          })!
        : undefined,
  }))
  const rename = vi.fn(async () => {})
  const remove = vi.fn(async () => {})
  const root = mountBrowser(Browser, { did, devices, skipped: 0, rename, remove })
  root.style.width = '320px'
  async function choose(trigger: HTMLButtonElement, action: 'rename' | 'delete') {
    trigger.click()
    root.querySelector<HTMLButtonElement>(`:popover-open .${action}`)!.click()
    await nextTick()
  }
  return { root, rename, remove, choose }
}

async function enter(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input'))
  await nextTick()
}

const fixtureDid = 'did:example:devices'
async function arrive(id: string, did = fixtureDid) {
  visit(`#${await deviceAnchor(did, id)}`)
}

test('a fragment present before unlock focuses the right duplicate name after mount', async () => {
  await arrive('private-1')
  const { root, rename, remove } = mount(true, fixtureDid)
  const heading = root.querySelectorAll('li .details h2')[1]
  await poll(() => expect(document.activeElement).toBe(heading))
  const bounds = heading.getBoundingClientRect()
  expect(bounds.top).toBeGreaterThanOrEqual(0)
  expect(bounds.bottom).toBeLessThanOrEqual(innerHeight)
  expect(getComputedStyle(heading.closest('li')!).boxShadow).not.toBe('none')
  for (const value of ['private-1', fixtureDid]) {
    expect(root.innerHTML).not.toContain(value)
    expect(location.hash).not.toContain(value)
  }
  expect(rename).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
})

test('same-page links use visible order and respect filters', async () => {
  const { root } = mount(false, fixtureDid)
  const input = root.querySelector('input')!
  await enter(input, 'mobile')
  await arrive('private-3')
  window.dispatchEvent(new Event('hashchange'))
  await poll(() => expect(document.activeElement).toBe(root.querySelectorAll('.details h2')[1]))
  expect(document.activeElement?.textContent).toContain('Fennec')
  await arrive('private-0')
  window.dispatchEvent(new Event('hashchange'))
  await poll(() => expect(root.innerText).toContain('filters hide the linked device'))
  expect(input.value).toBe('mobile')
  expect(root.querySelectorAll('.details')).toHaveLength(2)
})

test.each([
  ['missing record', 'private-99', fixtureDid],
  ['different account', 'private-0', 'did:example:other'],
])('a device link never falls back to another record: %s', async (_, id, did) => {
  await arrive(id, did)
  const { root } = mount(false, fixtureDid)
  await poll(() => expect(root.innerText).toContain('linked device isn’t available'))
  expect(root.querySelector('li :focus')).toBeNull()
  expect(root.querySelectorAll('.details')).toHaveLength(4)
})

test('the device header toggles tabs without covering the menu or search', async () => {
  const { root } = mount(true)
  const row = root.querySelector('li')!
  const toggle = row.querySelector('button.tab-count')
  function hit(selector: string) {
    const target = row.querySelector(selector)!
    target.scrollIntoView({ block: 'center' })
    const rect = target.getBoundingClientRect()
    return document.elementFromPoint(
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
    ) as HTMLElement
  }
  for (const width of ['320px', '720px']) {
    root.style.width = width
    expect(hit('h2')).toBe(toggle)
    hit('h2').click()
    await nextTick()
    expect(hit('.more').closest('button')).toBe(row.querySelector('.more'))
    expect(hit('.tabs input')).toBe(row.querySelector('.tabs input'))
    hit('.details p').click()
    await nextTick()
    expect(row.querySelector('.tabs')).toBeNull()
  }
})

test('opens matching tabs locally and respects pinning, order and safe current URLs', async () => {
  const { root } = mount(true)
  const search = root.querySelector('input')!
  await enter(search, 'zen garden')
  expect(root.querySelector('.tab-count')?.getAttribute('aria-expanded')).toBe('true')
  expect(root.querySelectorAll('.tabs a')).toHaveLength(1)
  expect(root.querySelector('.tabs input')).toBeNull()
  expect(root.innerText).toContain('Seeds')
  await enter(search, '')
  root.querySelector<HTMLButtonElement>('.tab-count')!.click()
  await nextTick()
  const links = () => [...root.querySelectorAll<HTMLAnchorElement>('.tabs a')].map((a) => a.href)
  expect(links()).toEqual(['https://shop.example/', 'https://example.org/'])
  expect(root.innerHTML).not.toContain('icon.example')
  expect(root.querySelector('.tabs strong')?.textContent).toBe('Pinned')
  expect(root.querySelector('.tab-count')?.textContent?.trim()).toBe('2 open tabs')
  const local = root.querySelector<HTMLInputElement>('.tabs input')!
  await enter(local, 'GARDEN shop')
  expect(links()).toEqual(['https://shop.example/'])
  expect(search.value).toBe('')
  await enter(local, 'missing')
  expect(root.innerText).toContain('No matching tabs.')
  local.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await nextTick()
  expect(links()).toHaveLength(2)
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
  local.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await nextTick()
  expect(root.querySelector('.tabs')).toBeNull()
  expect(document.activeElement).toBe(root.querySelector('.tab-count'))
})

test('sharing a device tab reviews only the current URL and validates edits', async () => {
  const { root } = mount(true)
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  onTestFinished(() => open.mockRestore())
  root.querySelector<HTMLButtonElement>('.tab-count')!.click()
  await nextTick()
  await userEvent.click(root.querySelector('[aria-label="Share tab: Reading list"]')!)
  const dialog = root.querySelector<HTMLDialogElement>('dialog[open]')!
  const input = dialog.querySelector('input')!
  expect(input.value).toBe('https://example.org/')
  const kipclip = [...dialog.querySelectorAll('button')].find((b) =>
    b.textContent.includes('Kipclip'),
  )!
  await enter(input, 'https://user:password@example.org/')
  kipclip.click()
  await nextTick()
  expect(dialog.querySelector('[role=alert]')).toBeVisible()
  expect(open).not.toHaveBeenCalled()
  const url = 'https://example.org/?a=1&b=2#here'
  await enter(input, url)
  kipclip.click()
  expect(open).toHaveBeenCalledWith(
    'https://kipclip.com/save?url=' + encodeURIComponent(url),
    '_blank',
    expect.stringContaining('noopener,noreferrer'),
  )
  expect(dialog.open).toBe(false)
})

test('expanded tab links include metadata and a separate keyboard target for sharing', async () => {
  await viewport(360, 800)
  const theme = document.documentElement.dataset.theme
  document.documentElement.dataset.theme = 'dark'
  onTestFinished(() => {
    if (theme) document.documentElement.dataset.theme = theme
    else delete document.documentElement.dataset.theme
  })
  const { root } = mount(true)
  root.style.width = '100%'
  root.querySelector<HTMLButtonElement>('.tab-count')!.click()
  await nextTick()
  await document.fonts.ready
  const [first, second] = root.querySelectorAll<HTMLAnchorElement>('.tabs a')
  const site = first.querySelector('.meta bdi')!
  expect(second.getBoundingClientRect().top - first.getBoundingClientRect().bottom).toBe(4)
  expect(getComputedStyle(second.parentElement!).borderTopWidth).toBe('0px')
  const background = getComputedStyle(first).backgroundColor
  await userEvent.hover(site)
  await poll(() => expect(getComputedStyle(first).backgroundColor).not.toBe(background))
  expect(getComputedStyle(first).textDecorationLine).toBe('none')
  root.querySelector<HTMLInputElement>('.tabs input')!.focus()
  await userEvent.keyboard('{Tab}')
  expect(first).toHaveFocus()
  expect(getComputedStyle(first).outlineStyle).toBe('solid')
  await userEvent.keyboard('{Tab}')
  expect(root.querySelector('.tabs .share')).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await poll(() => expect(root.querySelector('dialog[open]')).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await poll(() => expect(root.querySelector('.tabs .share')).toHaveFocus())
  await userEvent.keyboard('{Tab}')
  expect(second).toHaveFocus()
  const title = second.querySelector(':scope > bdi')!
  const box = second.getBoundingClientRect()
  const label = title.getBoundingClientRect()
  const arrow = second.querySelector('svg')!.getBoundingClientRect()
  expect(title.textContent).toBe('Reading list')
  expect(label.height).toBeLessThanOrEqual(parseFloat(getComputedStyle(title).lineHeight) + 1)
  expect(label.width).toBeGreaterThan(200)
  expect(label.left - box.left).toBeGreaterThanOrEqual(10)
  expect(box.right - arrow.right).toBeGreaterThanOrEqual(10)
  expect(box.right - arrow.right).toBeLessThan(20)
  expect(second.querySelector('.meta')!.getBoundingClientRect().top).toBeGreaterThan(label.bottom)
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
  expect(getComputedStyle(second.parentElement!).borderImageSource).toContain('linear-gradient')
})

test('distinguishes browsers sharing a name and filters mobile clients locally', async () => {
  const { root } = mount()
  for (const text of [
    'Zen Desktop',
    '1.26b',
    'macOS',
    'Firefox Desktop',
    'Firefox Mobile',
    'Fennec Mobile',
  ])
    expect(root.innerText).toContain(text)
  expect(root.innerHTML).not.toContain('private-')
  expect(root.querySelectorAll('.zen svg circle')).toHaveLength(3)
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
  const type = root.querySelector<HTMLSelectElement>('select[aria-label="Device type"]')!
  const search = root.querySelector('input')!.getBoundingClientRect()
  expect(type.getBoundingClientRect().top).toBeLessThan(search.bottom)
  type.value = 'Mobile'
  type.dispatchEvent(new Event('change'))
  await nextTick()
  expect(root.querySelectorAll('li')).toHaveLength(2)
  const input = root.querySelector('input')!
  await enter(input, 'firefox')
  expect(root.querySelectorAll('li')).toHaveLength(1)
  expect(root.innerText).toContain('iPhone')
  expect(root.querySelector('.summary')?.textContent).toContain('1 device matched')
  root.querySelector<HTMLButtonElement>('.tools .erase')!.click()
  await nextTick()
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe('')
  expect(root.querySelectorAll('li')).toHaveLength(2)
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
  expect(document.activeElement).toBe(root.querySelector('.more'))
})

test('places the device menu next to its own trigger', () => {
  const { root } = mount()
  for (const trigger of root.querySelectorAll<HTMLButtonElement>('.more')) {
    trigger.scrollIntoView({ block: 'center' })
    trigger.click()
    const button = trigger.getBoundingClientRect()
    const menu = root.querySelector<HTMLElement>(':popover-open')!
    const bounds = menu.getBoundingClientRect()
    expect(bounds.right).toBeCloseTo(button.right, 0)
    expect(
      Math.min(Math.abs(bounds.top - button.bottom), Math.abs(bounds.bottom - button.top)),
    ).toBeLessThan(1)
    menu.hidePopover()
  }
})

test('renames the selected record only, with a nonempty changed name', async () => {
  const { root, rename, choose } = mount()
  const trigger = root.querySelectorAll<HTMLButtonElement>('.more')[1]
  expect(root.innerText).not.toContain('Rename')
  expect(root.innerText).not.toContain('Delete')
  await choose(trigger, 'rename')
  const input = root.querySelector('form input') as HTMLInputElement
  const save = root.querySelector('button[type=submit]') as HTMLButtonElement
  expect(save.disabled).toBe(true)
  for (const value of [' ', 'x'.repeat(81), ' Home ']) {
    await enter(input, value)
    expect(save.disabled).toBe(value !== ' Home ')
  }
  save.click()
  expect(rename).toHaveBeenCalledWith('private-1', 'Home')
  await poll(() => expect(root.innerText).toContain('Device name saved'))
})

test('delete requires confirmation and targets only the chosen client', async () => {
  const { root, remove, rename, choose } = mount()
  const button = root.querySelectorAll<HTMLButtonElement>('.more')[1]
  await choose(button, 'delete')
  const cancel = root.querySelector<HTMLButtonElement>('form button')!
  expect(document.activeElement).toBe(cancel)
  expect(root.innerText).toContain('may reappear')
  cancel.click()
  await nextTick()
  expect(remove).not.toHaveBeenCalled()
  const restored = root.querySelectorAll<HTMLButtonElement>('.more')[1]
  expect(document.activeElement).toBe(restored)
  await choose(restored, 'delete')
  root.querySelector<HTMLButtonElement>('form button[type=submit]')!.click()
  await poll(() => expect(root.innerText).toContain('Device record deleted'))
  expect(remove).toHaveBeenCalledExactlyOnceWith('private-1')
  expect(rename).not.toHaveBeenCalled()
})
