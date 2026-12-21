import { h, nextTick, ref } from 'vue'
import { expect, onTestFinished, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { mountBrowser, viewport, visit } from '../../../test/support/mount-browser'
import { describeDevice, openDevices } from '../../../src/client/devices'
import { poll } from '../../../test/support/poll'
import OverviewDevices from '../settings/OverviewDevices.vue'
import Browser from './Browser.vue'
import '../../assets/css/base.css'

vi.mock('../../../src/client/devices', async (original) => ({
  ...(await original<typeof import('../../../src/client/devices')>()),
  openDevices: vi.fn(),
}))
vi.mock('../settings/useOverview', () => ({
  useOverview: () => ({
    unlocked: ref(true),
    account: ref({ did: 'did:example:fixture' }),
    now: ref(Date.now()),
  }),
}))
vi.mock('../../composables/useLibraryUnlock', () => ({
  useLibraryUnlock({
    account,
    open,
  }: {
    account: { did: string }
    open: (account: { did: string }, signal: AbortSignal) => Promise<void>
  }) {
    const ready = ref(false)
    void open(account, new AbortController().signal).then(() => (ready.value = true))
    return { ready, busy: ref(false) }
  },
}))

test.each([1024, 375])(
  'shared device marks, full-row hover and link focus at %ipx',
  async (width) => {
    await viewport(width, 800)
    const theme = document.documentElement.dataset.theme
    document.documentElement.dataset.theme = 'dark'
    onTestFinished(() => {
      if (theme) document.documentElement.dataset.theme = theme
      else delete document.documentElement.dataset.theme
    })
    const devices = [
      { name: 'Zen on Studio', type: 'desktop', os: 'Darwin', version: '1.26b' },
      { name: 'Firefox on iPhone', type: 'mobile', os: 'iOS' },
      { name: 'Reader', type: 'tablet', application: 'Fennec' },
      { name: 'Home laptop', type: 'desktop', os: 'WINNT' },
    ].map((item, index) => ({
      ...describeDevice(item),
      id: `fixture-${index}`,
      modified: Math.floor(Date.now() / 1000) - [180, 1800, 14400, 86400][index],
    }))
    const data = { devices, skipped: 0, tabsUnavailable: false, rename: vi.fn(), remove: vi.fn() }
    vi.mocked(openDevices).mockResolvedValue(data)
    const showBrowser = ref(false)
    const root = mountBrowser(() => {
      if (showBrowser.value) return h(Browser, { ...data, did: 'did:example:fixture' })
      return h('div', { class: 'af-setup', style: 'max-width:480px;margin:auto;padding:16px' }, [
        h('div', { style: 'background:var(--panel);padding:16px' }, [h(OverviewDevices)]),
      ])
    })
    await poll(() => expect(root.querySelectorAll('.device')).toHaveLength(4))
    await document.fonts.ready
    const row = root.querySelector<HTMLAnchorElement>('.device')!
    const marks = () => [...root.querySelectorAll('.mark')].map((el) => el.className)
    const previewMarks = marks()
    expect(row.querySelectorAll('.zen circle')).toHaveLength(3)
    const text = row.querySelector('strong')!
    const second = root.querySelectorAll('.device')[1]
    expect(second.getBoundingClientRect().top - row.getBoundingClientRect().bottom).toBe(4)
    expect(getComputedStyle(second.parentElement!).borderTopWidth).toBe('0px')
    expect(getComputedStyle(second.parentElement!).borderImageSource).toContain('linear-gradient')
    expect(getComputedStyle(text).color).toBe('rgb(246, 247, 255)')
    const background = getComputedStyle(row).backgroundColor
    for (const part of [text, row.querySelector('.mark')!, row.querySelector(':scope > svg')!]) {
      await userEvent.hover(part)
      await poll(() => expect(getComputedStyle(row).backgroundColor).not.toBe(background))
      expect(getComputedStyle(row).textDecorationLine).toBe('none')
      expect(getComputedStyle(text).textDecorationLine).toBe('none')
      await poll(() => expect(getComputedStyle(text).color).toBe('rgb(173, 191, 255)'))
    }
    expect(row.offsetWidth).toBe(row.parentElement!.clientWidth)
    root.querySelector<HTMLAnchorElement>('h2 a')!.focus()
    await userEvent.keyboard('{Tab}')
    expect(row).toHaveFocus()
    expect(getComputedStyle(row).outlineStyle).toBe('solid')
    visit(row.href)
    showBrowser.value = true
    await nextTick()
    expect(root.innerText).toContain('Devices may still appear here after you disconnect them.')
    expect(root.querySelector('a[href="/settings/clients"]')).toHaveAccessibleName(
      'Manage device access',
    )
    const first = root.querySelector('li')!
    const updated = first.querySelector('time')!
    const date = new Date(devices[0].modified * 1000)
    expect(updated.dateTime).toBe(date.toISOString())
    expect(updated.title).toBe(date.toLocaleString())
    expect(updated.textContent).toContain('minutes ago')
    expect(updated.querySelector('.sr-only')!.textContent).toContain(date.toLocaleString())
    expect(root.innerText).toContain('Desktop · Windows')
    expect(root.innerText).not.toContain('Browser unknown')
    const heading = first.querySelector('h2')!
    await poll(() => expect(document.activeElement).toBe(heading))
    expect(marks()).toEqual(previewMarks)
    expect(getComputedStyle(heading).outlineStyle).toBe('none')
    expect(getComputedStyle(first).boxShadow).toContain('0px 0px 0px 1px inset')
    expect(getComputedStyle(first).borderColor).toBe('rgb(255, 152, 92)')
    expect(getComputedStyle(first).borderTopLeftRadius).not.toBe('0px')
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
    const bounds = first.getBoundingClientRect()
    await userEvent.keyboard('{Tab}')
    expect(first.querySelector('.more')).toHaveFocus()
    const action = first.querySelector('.more')!.getBoundingClientRect()
    expect(action.width).toBeGreaterThanOrEqual(44)
    expect(action.height).toBeGreaterThanOrEqual(44)
    expect(getComputedStyle(first).boxShadow).toBe('none')
    expect(getComputedStyle(first.querySelector('.more')!).outlineStyle).toBe('solid')
    expect(first.getBoundingClientRect().toJSON()).toEqual(bounds.toJSON())
  },
)
