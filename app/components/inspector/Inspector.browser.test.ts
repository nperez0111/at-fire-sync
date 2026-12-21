import { afterEach, expect, test, vi } from 'vitest'
import { cdp, page } from 'vitest/browser'
import { createApp, h } from 'vue'
import { CollectionConflictError } from '../../../src/client/collections/errors'
import '../../assets/css/base.css'
import Shell from '../workspace/Shell.vue'
import Inspector from './Inspector.vue'

const editor = page.getByRole('textbox', { name: 'Record JSON' })
const button = (name: string | RegExp) => page.getByRole('button', { name })
const initial = {
  id: 'alpha',
  title: 'Initial',
  histUri: 'https://example.org/',
  visits: [{ date: 1700000000000000, type: 1 }],
}
const first = {
  records: [
    { id: 'alpha', modified: 1700000000, value: initial },
    { id: 'beta', modified: 1700000001, value: null, error: 'private error' },
    { id: 'removed', modified: 1700000002, value: { id: 'removed', deleted: true } },
  ],
  next: 'cursor',
}
const second = { records: [{ id: 'gamma', modified: 1700000002, value: { id: 'gamma' } }] }
const update = { ...initial, title: 'Updated' }
let cleanup: () => void

function mount(
  editable = true,
  collection = 'history',
  initialPage: {
    records: { id: string; modified: number; value: unknown; error?: string }[]
    next?: string
  } = first,
  withShell = false,
) {
  const controller = new AbortController()
  const session = {
    page: vi.fn(async (offset?: string): Promise<typeof initialPage> =>
      offset === first.next ? second : first,
    ),
    save: vi.fn(async (_id: string, _value: unknown) => {}),
  }
  const root = document.createElement('div')
  document.body.append(root)
  const invalidate = vi.fn()
  const lock = vi.fn()
  const props = {
    collection,
    editable,
    trusted: false,
    first: initialPage,
    session,
    signal: controller.signal,
    onInvalidate: invalidate,
    onLock: lock,
  }
  if (withShell) vi.stubGlobal('useRoute', () => ({ path: `/settings/collections/${collection}` }))
  const app = withShell
    ? createApp(() =>
        h(Shell, { did: 'did:example:alice', unlockMode: 'temporary' }, () => h(Inspector, props)),
      )
    : createApp(Inspector, props)
  app.mount(root)
  cleanup = () => {
    controller.abort()
    app.unmount()
    root.remove()
    if (withShell) vi.unstubAllGlobals()
  }
  return { session, invalidate, root, controller, lock }
}
afterEach(() => cleanup())

test('forced colors mark the current record after focus moves to the editor', async () => {
  mount()
  const session = cdp()
  try {
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    })
    const marker = (name: RegExp) =>
      getComputedStyle(button(name).element(), '::before').borderInlineStartWidth
    expect(marker(/alpha/)).toBe('4px')
    await button(/beta/).click()
    expect(marker(/beta/)).toBe('4px')
    expect(marker(/alpha/)).toBe('0px')
    await button(/alpha/).click()
    await editor.fill(JSON.stringify(update))
    expect(marker(/alpha/)).toBe('4px')
    expect(marker(/beta/)).toBe('0px')
  } finally {
    await session.send('Emulation.setEmulatedMedia', { features: [] })
  }
})

test('disabled records do not highlight on hover while editing', async () => {
  mount()
  await editor.fill(JSON.stringify(update))
  const row = button(/beta/)
  await expect.element(row).toBeDisabled()
  await row.hover()
  expect(getComputedStyle(row.element()).backgroundColor).toBe('rgba(0, 0, 0, 0)')
  expect(row.element().getAnimations()).toHaveLength(0)
})

test('selection marks the current record immediately and review keeps JSON still', async () => {
  const { root } = mount()
  const motion = matchMedia('(prefers-reduced-motion: no-preference)').matches
  const heading = root.querySelector('h1')!
  expect(getComputedStyle(heading).animationDuration).toBe(motion ? '0.16s' : '0s')
  const row = button(/beta/).element()
  await button(/beta/).click()
  expect(row.getAttribute('aria-current')).toBe('true')
  expect(getComputedStyle(row).boxShadow).not.toBe('none')
  if (motion) expect(getComputedStyle(row).transitionProperty).toBe('background-color')
  await button(/alpha/).click()
  expect(editor.element().getAnimations()).toHaveLength(0)
  await editor.fill(JSON.stringify(update))
  await button('Review changes').click()
  const controls = page.getByRole('group', { name: 'Save actions' }).element()
  expect(getComputedStyle(controls).animationDuration).toBe(motion ? '0.15s' : '0s')
  for (const json of root.querySelectorAll('pre')) expect(json.getAnimations()).toHaveLength(0)
})

test('Actions keeps both save controls fully visible at 320 × 225', async () => {
  mount(true, 'history', first, true)
  const { innerWidth, innerHeight } = window
  try {
    await page.viewport(320, 225)
    await editor.fill(JSON.stringify(update))
    await button('Review changes').click()
    await button('Actions').click()
    await expect.element(page.getByRole('group', { name: 'Save actions' })).toHaveFocus()
    for (const name of ['Back to editing', 'Confirm save']) {
      const control = button(name).element()
      const bounds = control.getBoundingClientRect()
      expect(bounds.top).toBeGreaterThanOrEqual(0)
      expect(bounds.bottom).toBeLessThanOrEqual(window.innerHeight)
      expect(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.bottom - 2)).toBe(
        control,
      )
    }
  } finally {
    await page.viewport(innerWidth, innerHeight)
  }
})

test('an empty collection links back to data without suggesting other pages', async () => {
  const { root } = mount(true, 'history', { records: [] })
  root.style.width = '320px'
  await expect
    .element(page.getByRole('heading', { name: 'This collection is empty' }))
    .toBeVisible()
  await expect.element(page.getByText('Sync Now')).toBeVisible()
  const illustration = root.querySelector('img')
  expect(illustration).toHaveAttribute('src', '/illustrations/empty-records.svg')
  expect(illustration).toHaveAttribute('alt', '')
  await illustration!.decode()
  await expect
    .element(page.getByRole('link', { name: 'Back to account data' }))
    .toHaveAttribute('href', '/settings/account#data')
  await expect.element(button('Next')).not.toBeInTheDocument()
  await expect.element(button('Previous')).not.toBeInTheDocument()
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
})

test('empty pages offer only available directions and can lead back to records', async () => {
  const { session, root } = mount()
  session.page
    .mockResolvedValueOnce({ records: [], next: 'last' })
    .mockResolvedValueOnce({ records: [] })
  await button('Next').click()
  await expect.element(page.getByRole('heading', { name: 'No records on this page' })).toBeVisible()
  await expect.element(page.getByText('Page 2 · 0 records')).toBeVisible()
  expect(root.querySelector('article')).toBeNull()
  expect(root.querySelector('[aria-current=true]')).toBeNull()
  expect(root.querySelector('img')).toBeNull()
  expect(root.textContent).not.toContain('Sync Now')
  await expect
    .element(page.getByText('Check another page or return to your collections.'))
    .toBeVisible()
  await expect.element(button('Previous')).toBeEnabled()
  await button('Next').click()
  await expect.element(button('Next')).not.toBeInTheDocument()
  await expect.element(page.getByText('Page 3 · 0 records')).toHaveFocus()
  await expect.element(page.getByRole('link', { name: 'Back to account data' })).toBeVisible()
  await button('Previous').click()
  await expect.element(button(/^gamma /)).toBeVisible()
})

test('loading and failed requests never report an empty result for the requested page', async () => {
  const { session, root } = mount(true, 'history', { records: [], next: 'cursor' })
  await expect.element(button('Previous')).not.toBeInTheDocument()
  const pending = Promise.withResolvers<typeof second>()
  session.page.mockReturnValueOnce(pending.promise)
  await button('Next').click()
  await expect.element(page.getByText('Loading records…')).toBeVisible()
  await expect.element(button('Next')).toBeDisabled()
  expect(root.textContent).not.toMatch(/No records|collection is empty/)
  pending.reject(new Error('private error'))
  await expect.element(page.getByText(/Couldn’t load that page/)).toBeVisible()
  expect(root.textContent).not.toMatch(/No records|collection is empty|private error/)
  await button('Next').click()
  await expect.element(button(/^gamma /)).toBeVisible()
})

test('a pagination conflict makes the loaded snapshot read only until a fresh reload', async () => {
  const { session } = mount()
  await expect.element(editor).toBeVisible()
  session.page.mockRejectedValueOnce(new CollectionConflictError())
  await button('Next').click()
  await expect.element(page.getByText(/Sync changed/)).toBeVisible()
  await expect
    .element(page.getByRole('link', { name: 'Reload collection' }))
    .toHaveAttribute('href', '/settings/collections/history')
  await expect.element(button('Next')).toBeDisabled()
  await expect.element(editor).not.toBeInTheDocument()
  await button(/^removed /).click()
  await button(/^alpha /).click()
  await expect.element(page.getByText(/Initial/)).toBeVisible()
  await expect.element(editor).not.toBeInTheDocument()
  await expect.element(button('Review changes')).not.toBeInTheDocument()
  await expect.element(button(/Discard/)).not.toBeInTheDocument()
})

test('a page error with the same message is retryable without disabling the editor', async () => {
  const { session } = mount()
  session.page.mockRejectedValueOnce(new Error(new CollectionConflictError().message))
  await button('Next').click()
  await expect.element(page.getByText(/Couldn’t load that page/)).toBeVisible()
  await expect.element(editor).toBeVisible()
  await button('Next').click()
  await expect.element(button(/^gamma /)).toBeVisible()
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
})

test('partially readable and unreadable pages preserve records and report read failures', async () => {
  const { session, root } = mount()
  await expect.element(page.getByText(/Some records on this page/)).toBeVisible()
  await expect.element(editor).toBeVisible()
  session.page.mockResolvedValueOnce({ records: [first.records[1]] })
  await button('Next').click()
  await expect.element(page.getByText(/None of the records on this page/)).toBeVisible()
  expect(root.querySelector('img')).toBeNull()
  await expect.element(page.getByRole('alert')).toBeVisible()
  await expect.element(button(/^beta /)).toBeVisible()
  expect(root.textContent).not.toMatch(/No records|collection is empty|private error/)
})

test('identifies the collection and links back to Account data', async () => {
  mount()
  await expect.element(page.getByRole('heading', { name: 'Browsing history' })).toBeVisible()
  await expect.element(page.getByRole('heading', { name: 'Record details' })).toBeVisible()
  await expect.element(page.getByText('history')).toBeVisible()
  await expect.element(page.getByText('Editable JSON')).toBeVisible()
  await expect
    .element(page.getByRole('link', { name: 'Back to account data' }))
    .toHaveAttribute('href', '/settings/account#data')
  await expect.element(page.getByText('Page 1 · 3 records')).toBeVisible()
  await expect.element(page.getByText(/Your draft stays in this tab/)).toBeVisible()
})

test('protected key material uses a neutral message and one page needs no pager', async () => {
  const { root } = mount(false, 'crypto', {
    records: [
      {
        id: 'keys',
        modified: 1700000000,
        value: null,
        error: 'Encryption key material is hidden.',
      },
    ],
  })
  await expect.element(button('Next')).not.toBeInTheDocument()
  await expect.element(button('Previous')).not.toBeInTheDocument()
  await expect.element(page.getByText(/Protected record/)).toBeVisible()
  expect(root.querySelector('img')).toBeNull()
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
  expect(root.textContent).not.toContain('Unreadable')
})

test('review fits a 320px panel at normal and double scale and supports jumping to both versions and actions', async () => {
  const { root } = mount()
  root.style.width = '320px'
  const draft = { ...update, ['private-key-' + 'x'.repeat(200)]: 'private value' }
  await editor.fill(JSON.stringify(draft))
  await button('Review changes').click()
  await expect.element(page.getByText('2 top-level fields changed: title and more.')).toBeVisible()
  for (const zoom of [1, 2]) {
    root.style.width = `${320 / zoom}px`
    root.style.zoom = String(zoom)
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth + 1)
  }
  root.style.width = '320px'
  root.style.zoom = '1'
  for (const name of ['Original', 'Proposed', 'Actions']) {
    const style = getComputedStyle(button(name).element())
    expect(style.textDecorationLine).toBe('none')
    expect(style.borderTopStyle).toBe('solid')
  }
  for (const name of ['Original', 'Proposed']) {
    await button(name).click()
    await expect.element(page.getByRole('heading', { name })).toHaveFocus()
  }
  await button('Actions').click()
  await expect.element(page.getByRole('group', { name: 'Save actions' })).toHaveFocus()
})

test('refresh returns to the saved record even when the first page has changed order', async () => {
  const { session } = mount()
  session.page.mockResolvedValueOnce({
    records: [first.records[1], { id: 'alpha', modified: 1700000010, value: update }],
    next: 'cursor',
  })
  await editor.fill(JSON.stringify(update))
  await button('Review changes').click()
  await button('Confirm save').click()
  await expect.element(page.getByText(/first page. Your saved record is selected/)).toBeVisible()
  await expect.element(button(/^alpha /)).toHaveAttribute('aria-current', 'true')
  await expect.element(editor).toHaveValue(JSON.stringify(update, null, 2))
})

test('pages both ways and keeps unreadable and protected records read only', async () => {
  const { root } = mount(false)
  await expect.element(editor).not.toBeInTheDocument()
  await expect.element(page.getByText('Read only')).toBeVisible()
  await button(/^removed /).click()
  await button('Next').click()
  await expect.element(page.getByText('Page 2 · 1 record')).toBeVisible()
  await expect.element(page.getByText('Page 2 · 1 record')).toHaveFocus()
  await expect.element(button(/^gamma /)).toHaveAttribute('aria-current', 'true')
  await expect.element(button(/^gamma /)).toBeVisible()
  await expect.element(button('Next')).toBeDisabled()
  await button('Previous').click()
  await expect.element(button(/^alpha /)).toHaveAttribute('aria-current', 'true')
  await button(/^beta /).click()
  await expect.element(page.getByRole('alert')).toBeVisible()
  await expect.element(page.getByText(/couldn’t be decrypted/)).toBeVisible()
  expect(root.textContent).not.toContain('private error')
  expect(root.textContent).not.toContain('Initial')
})

test('dirty drafts block navigation and malformed edits cannot be reviewed', async () => {
  mount()
  await editor.fill('{')
  await expect.element(button('Review changes')).toBeDisabled()
  await expect.element(button('Next')).toBeDisabled()
  await expect.element(button(/^beta /)).toBeDisabled()
  await editor.fill('{"id":"other"}')
  await expect.element(button('Review changes')).toBeDisabled()
  await editor.fill(JSON.stringify({ ...update, visits: [] }))
  await expect.element(button('Review changes')).toBeDisabled()
  await editor.fill(JSON.stringify(update))
  await expect.element(button('Review changes')).toBeEnabled()
  await button('Discard changes').click()
  await expect.element(editor).toHaveValue(JSON.stringify(first.records[0].value, null, 2))
  await button(/^beta /).click()
  await expect.element(editor).not.toBeInTheDocument()
  await button(/^removed /).click()
  await expect.element(editor).not.toBeInTheDocument()
})

test('Zen structural edits can be discarded or confirmed without an extra gate', async () => {
  const space = { id: 'work', kind: 'space', data: { children: ['tab'] } }
  const proposed = { ...space, data: { children: ['missing'] } }
  const { session } = mount(true, 'spaces', {
    records: [{ id: space.id, modified: 1700000000, value: space }],
  })
  await expect.element(page.getByText(/Related Zen records/)).toBeVisible()
  await editor.fill(JSON.stringify(proposed))
  await button('Review changes').click()
  await button('Back to editing').click()
  await button('Discard changes').click()
  await expect.element(editor).toHaveValue(JSON.stringify(space, null, 2))
  expect(session.save).not.toHaveBeenCalled()

  session.save.mockRejectedValueOnce(new CollectionConflictError())
  await editor.fill(JSON.stringify(proposed))
  await button('Review changes').click()
  await expect.element(page.getByRole('checkbox')).not.toBeInTheDocument()
  await button('Confirm save').click()
  expect(session.save).toHaveBeenCalledWith(space.id, proposed)
  await expect.element(page.getByText(/Sync changed/)).toBeVisible()
  await expect.element(button('Confirm save')).not.toBeInTheDocument()
})

test('a custom collection requires fresh acknowledgement on every review', async () => {
  const { session } = mount(true, 'custom')
  await editor.fill(JSON.stringify(update))
  await button('Review changes').click()
  const consent = page.getByRole('checkbox', { name: /no schema validation for custom/ })
  await expect.element(button('Confirm save')).toBeDisabled()
  await consent.click()
  await button('Back to editing').click()
  await button('Review changes').click()
  await expect.element(button('Confirm save')).toBeDisabled()
  await consent.click()
  await button('Confirm save').click()
  expect(session.save).toHaveBeenCalledWith('alpha', update)
})

test('shows both versions and writes only on confirmation, then reads a new first page', async () => {
  const { session } = mount()
  await editor.fill(JSON.stringify(update))
  await button('Review changes').click()
  await expect.element(page.getByText(/Initial/)).toBeVisible()
  await expect.element(page.getByText(/Updated/)).toBeVisible()
  expect(session.save).not.toHaveBeenCalled()
  session.page.mockResolvedValueOnce(second)
  await button('Confirm save').click()
  expect(session.save).toHaveBeenCalledWith('alpha', update)
  await expect.element(button(/^gamma /)).toBeVisible()
  await expect.element(page.getByText(/Saved to your Space/)).toBeVisible()
})

test('an uncertain write prevents blind retry and hides private errors', async () => {
  const { session, root, lock, invalidate } = mount()
  session.save.mockRejectedValueOnce(new Error('private error'))
  await editor.fill(JSON.stringify(update))
  await button('Review changes').click()
  await button('Confirm save').click()
  await expect.element(page.getByText(/Save unconfirmed/)).toBeVisible()
  expect(root.textContent).not.toContain('private error')
  await expect.element(button('Confirm save')).not.toBeInTheDocument()
  await button('Discard and lock').click()
  expect(lock).toHaveBeenCalledOnce()
  expect(invalidate).not.toHaveBeenCalled()
})

test('a matching error message alone cannot confirm a conflict', async () => {
  const { session } = mount()
  session.save.mockRejectedValueOnce(new Error(new CollectionConflictError().message))
  await editor.fill(JSON.stringify(update))
  await button('Review changes').click()
  await button('Confirm save').click()
  await expect.element(page.getByText(/Save unconfirmed/)).toBeVisible()
})

test('conflicts leave the comparison visible without offering another write', async () => {
  const { session } = mount()
  session.save.mockRejectedValueOnce(new CollectionConflictError())
  await editor.fill(JSON.stringify(update))
  await button('Review changes').click()
  await button('Confirm save').click()
  await expect.element(page.getByText(/Sync changed/)).toBeVisible()
  await expect.element(page.getByText(/Updated/)).toBeVisible()
  await expect.element(button('Confirm save')).not.toBeInTheDocument()
})

test('a failed refresh after a successful save reports the write as saved and locks', async () => {
  const { session, invalidate } = mount()
  session.page.mockRejectedValueOnce(new Error('private error'))
  await editor.fill(JSON.stringify(update))
  await button('Review changes').click()
  await button('Confirm save').click()
  expect(invalidate).toHaveBeenCalledWith(expect.stringMatching(/^Saved, but/))
})
