import { expect, onTestFinished, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { createApp, shallowRef } from 'vue'
import type { SettingsData } from '../../../shared/settings'
import Dashboard from './Dashboard.vue'
import '../../assets/css/base.css'

const access = shallowRef('none')
vi.mock('../../composables/useBrowserTrust', async (original) => ({
  ...(await original<typeof import('../../composables/useBrowserTrust')>()),
  useBrowserTrust: () => ({ trust: access, pending: shallowRef() }),
}))
vi.mock('./OverviewTabs.vue', () => ({ default: () => null }))
vi.mock('./OverviewDevices.vue', () => ({ default: () => null }))

function mount(linked: boolean, issue?: 'missing' | 'format' | 'unavailable') {
  const row = { count: 4, bytes: 2048, modified: 1700000000 }
  const account: SettingsData = {
    name: 'test.example',
    did: 'did:plc:test',
    binding: 'test-binding',
    linked,
    welcome: false,
    devices: [],
    status: issue ? { spaceIssue: issue } : { collections: { clients: row, tabs: row } },
  }
  const root = document.createElement('div')
  const app = createApp(Dashboard, { account })
  const theme = document.documentElement.dataset.theme
  document.documentElement.dataset.theme = 'dark'
  vi.stubGlobal('fetch', vi.fn())
  vi.stubGlobal('useRoute', () => ({ path: '/settings' }))
  onTestFinished(() => {
    app.unmount()
    root.remove()
    if (theme) document.documentElement.dataset.theme = theme
    else delete document.documentElement.dataset.theme
    vi.unstubAllGlobals()
  })
  document.body.append(root)
  app.mount(root)
  return root.querySelector<HTMLElement>('.recovery-tile')!
}

function expectCentered(action: HTMLElement) {
  const box = action.getBoundingClientRect()
  const range = document.createRange()
  range.selectNodeContents(action)
  const text = range.getBoundingClientRect()
  expect(Math.abs(text.top + text.height / 2 - (box.top + box.height / 2))).toBeLessThan(2)
  expect(Math.abs(text.left + text.width / 2 - (box.left + box.width / 2))).toBeLessThan(2)
}

test.each([
  ['automatic', false, 1440],
  ['automatic', false, 320],
  ['automatic', true, 320],
  ['none', false, 360],
  ['paused', true, 1024],
  ['forgotten', true, 320],
  ['checking', true, 360],
  ['unavailable', false, 320],
] as const)('recovery actions: %s, linked %s at %ipx', async (state, linked, width) => {
  await page.viewport(width, 840)
  access.value = state
  const tile = mount(linked)
  await document.fonts.ready
  const actions = [...tile.querySelectorAll('a')]
  expect(actions).toHaveLength(2)
  const [manage, reset] = actions
  expect(manage).toHaveAccessibleName(linked ? 'Recovery options' : 'How to recover your key')
  expect(manage).toHaveAttribute('href', '/settings/recovery')
  expect(manage.classList.contains('af-action')).toBe(false)
  expect(!!tile.querySelector('.state svg')).toBe(state === 'automatic')
  const summary = tile.querySelector('summary')!
  expect(reset).not.toBeVisible()
  expect(tile.querySelector('#reset-warning')).not.toBeVisible()
  summary.focus()
  await userEvent.keyboard('{Enter}')
  expect(reset).toBeVisible()
  expect(tile.querySelector('#reset-warning')).toBeVisible()
  expect(reset).toHaveAccessibleName('Reset Sync…')
  expect(reset).toHaveAttribute('href', '/reset')
  expect(reset).toHaveAccessibleDescription(
    /permanently deletes your synced data and passkey backups. It disconnects all devices/,
  )
  expect(tile.scrollWidth).toBeLessThanOrEqual(tile.clientWidth)
  const first = manage.getBoundingClientRect()
  const second = reset.getBoundingClientRect()
  expect(summary.getBoundingClientRect().top).toBeGreaterThan(first.bottom)
  const intro = tile.querySelector('.recovery-details')!.getBoundingClientRect()
  const enter = tile.querySelector('button')?.getBoundingClientRect()
  if (enter) expect(enter.top - intro.bottom).toBe(16)
  expect(first.top - (enter ?? intro).bottom).toBe(16)
  const warning = tile.querySelector('#reset-warning')!.getBoundingClientRect()
  expect(second.top - warning.bottom).toBeGreaterThanOrEqual(8)
  for (const action of tile.querySelectorAll<HTMLElement>('a, button')) {
    expectCentered(action)
    expect(action.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    expect(getComputedStyle(action).textDecorationLine).toBe('none')
    expect(getComputedStyle(action).borderRadius).not.toBe('0px')
    action.focus()
    expect(action).toHaveFocus()
    expect(getComputedStyle(action).textDecorationLine).toBe('none')
  }
  expect(fetch).not.toHaveBeenCalled()
  reset.blur()
  for (const action of actions) {
    await page.getByRole('link', { name: action.innerText, exact: true }).hover()
    expect(getComputedStyle(action).textDecorationLine).toBe('none')
  }
})

test('wrapped recovery labels fit the tile and leave room for the warning', async () => {
  await page.viewport(320, 840)
  access.value = 'automatic'
  const tile = mount(false)
  await document.fonts.ready
  const actions = tile.querySelectorAll('a')
  tile.querySelector('summary')!.click()
  for (const action of actions) action.style.fontSize = '24px'
  for (const action of actions) expectCentered(action)
  const [first, second] = [...actions].map((action) => action.getBoundingClientRect())
  expect(first.height).toBeGreaterThan(60)
  expect(second.top).toBeGreaterThan(tile.querySelector('#reset-warning')!.getBoundingClientRect().bottom)
  expect(tile.scrollWidth).toBeLessThanOrEqual(tile.clientWidth)
})

test.each(['missing', 'format', 'unavailable'] as const)(
  'an unlinked %s Space never offers a reset',
  (issue) => {
    access.value = 'none'
    const tile = mount(false, issue)
    expect(tile.querySelector('a[href="/reset"]')).toBeNull()
    expect(tile.querySelectorAll('a')).toHaveLength(issue === 'missing' ? 0 : 1)
    if (issue !== 'missing') {
      const help = tile.querySelector('a')!
      expectCentered(help)
      expect(help).toHaveAccessibleName('How to recover your key')
      expect(help.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
      const intro = tile.querySelector('.recovery-details')!.getBoundingClientRect()
      expect(help.getBoundingClientRect().top - intro.bottom).toBe(16)
    }
  },
)
