import { expect, test, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { SyncConflictError } from '../../../packages/client/index'
import { readLogin } from '../../../src/client/passwords'
import Browser from './Browser.vue'

function mount(
  save: (id: string, username: string, password: string) => Promise<void>,
  ids = ['b', 'a'],
) {
  const root = document.createElement('div')
  document.body.append(root)
  const logins = ids.map((id) =>
    readLogin(id, {
      id,
      hostname: `https://${id}.example`,
      username: `user-${id}`,
      password: `sample-${id}`,
    })!,
  )
  const rows = ref(logins)
  const app = createApp(() => h(Browser, { logins: rows.value, skipped: 0, save }))
  app.mount(root)
  async function click(selector: string) {
    root.querySelector<HTMLButtonElement>(selector)!.click()
    await nextTick()
  }
  async function enter(selector: string, value: string) {
    const input = root.querySelector<HTMLInputElement>(selector)!
    input.value = value
    input.dispatchEvent(new Event('input'))
    await nextTick()
  }
  return {
    root,
    rows,
    click,
    enter,
    close() {
      app.unmount()
      root.remove()
    },
  }
}

test('search excludes passwords, and switching logins or leaving the window hides secrets', async () => {
  const { root, click, enter, close } = mount(vi.fn())
  try {
    expect(root.textContent).not.toContain('sample-')
    await enter('input', 'sample')
    expect(root.textContent).toContain('No matching logins')
    await enter('input', 'EXAMPLE user-b')
    expect(root.querySelectorAll('.item')).toHaveLength(1)
    await click('.tools button')
    expect(root.querySelectorAll('.item')).toHaveLength(2)
    expect(document.activeElement).toBe(root.querySelector('input'))
    await enter('input', 'user-b')
    await click('.item')
    await click('[aria-label="Show password"]')
    expect(root.textContent).toContain('sample-b')
    window.dispatchEvent(new Event('blur'))
    await nextTick()
    expect(root.textContent).not.toContain('sample-b')
    await click('[aria-label="Show password"]')
    const outside = document.createElement('button')
    root.append(outside)
    root.querySelector<HTMLButtonElement>('[aria-label="Hide password"]')!.focus()
    outside.focus()
    await nextTick()
    expect(root.textContent).not.toContain('sample-')
    await click('[aria-label="Show password"]')
    window.dispatchEvent(new Event('beforeprint'))
    await nextTick()
    expect(root.textContent).not.toContain('sample-')
    await click('[aria-label="Show password"]')
    await enter('input', '')
    expect(root.textContent).not.toContain('sample-')
  } finally {
    close()
  }
})

test('show more focuses the first added login and filtering resets the list', async () => {
  const ids = Array.from({ length: 101 }, (_, i) => String(i).padStart(3, '0'))
  const { root, click, enter, close } = mount(vi.fn(), ids)
  try {
    await click('.list .more')
    expect(document.activeElement).toBe(root.querySelectorAll('.item')[100])
    root.style.paddingTop = '60px'
    root.style.minHeight = '150vh'
    window.scrollTo(0, 100)
    await click('.list .top')
    expect(window.scrollY).toBe(0)
    expect(document.activeElement).toBe(root.querySelector('input'))
    await click('.item:nth-child(101)')
    await enter('input', 'absent')
    expect(root.querySelector('article')).toBeNull()
    await click('.empty button')
    expect(root.querySelectorAll('.item')).toHaveLength(100)
    expect(root.querySelector('[aria-current=true]')).toBe(root.querySelector('.item'))
    expect(document.activeElement).toBe(root.querySelector('input'))
  } finally {
    close()
  }
})

test('back masks the login before returning focus to its row', async () => {
  const { root, click, close } = mount(vi.fn())
  try {
    await click('.item:nth-child(2)')
    await click('[aria-label="Show password"]')
    expect(root.textContent).toContain('sample-b')
    await click('.back')
    expect(root.textContent).not.toContain('sample-b')
    expect(document.activeElement).toBe(root.querySelectorAll('.item')[1])
  } finally {
    close()
  }
})

test('keyboard navigation restores focus and Escape hides before cancelling', async () => {
  const save = vi.fn()
  const { root, click, enter, close } = mount(save)
  async function key(key: string) {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    await nextTick()
  }
  try {
    await enter('input', 'absent')
    expect(root.querySelector('article')).toBeNull()
    expect(root.querySelector('[aria-current=true]')).toBeNull()
    await click('.empty button')
    expect(document.activeElement).toBe(root.querySelector('input'))
    await key('ArrowDown')
    await key('ArrowDown')
    expect(document.activeElement).toBe(root.querySelectorAll('.item')[1])
    await click('.item:nth-child(2)')
    expect(document.activeElement).toBe(root.querySelector('.edit'))
    await click('.edit')
    expect(document.activeElement).toBe(root.querySelector('form input'))
    await enter('#replacement', 'draft')
    await click('form .row button')
    await key('Escape')
    expect(root.querySelector<HTMLInputElement>('#replacement')?.type).toBe('password')
    await key('Escape')
    expect(document.activeElement).toBe(root.querySelector('.edit'))
    await key('Escape')
    expect(document.activeElement).toBe(root.querySelectorAll('.item')[1])
    expect(document.activeElement?.getAttribute('aria-current')).toBe('true')
    expect(save).not.toHaveBeenCalled()
  } finally {
    close()
  }
})

test('confirms copies on the right field and clears feedback when changing logins', async () => {
  const { root, click, close } = mount(vi.fn())
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error('Denied'))
  try {
    await click('.item')
    const button = root.querySelector('[aria-label="Copy password"]')!
    const width = button.getBoundingClientRect().width
    await click('[aria-label="Show password"]')
    expect(root.textContent).toContain('sample-a')
    await click('[aria-label="Copy password"]')
    await nextTick()
    expect(write).toHaveBeenCalledWith('sample-a')
    expect(button.textContent).toContain('Copied')
    expect(button.getBoundingClientRect().width).toBe(width)
    expect(root.textContent).not.toContain('sample-a')
    await click('.item:nth-child(2)')
    expect(root.textContent).not.toContain('Copied')
    await click('[aria-label="Copy password"]')
    await nextTick()
    expect(root.textContent).toContain('Clipboard unavailable')
    expect(root.textContent).not.toContain('sample-b')
  } finally {
    write.mockRestore()
    close()
  }
})

test('keeps long credentials and actions inside narrow details', async () => {
  const { root, click, close } = mount(vi.fn())
  try {
    await click('.item')
    const article = root.querySelector('article')!
    article.style.width = '260px'
    article.querySelector('dd bdi')!.textContent = 'long'.repeat(30)
    article.querySelector('code')!.textContent = 'fixture'.repeat(20)
    expect(article.clientWidth).toBeGreaterThan(0)
    expect(article.scrollWidth).toBe(article.clientWidth)
    for (const button of article.querySelectorAll('button.copy')) {
      expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(
        article.getBoundingClientRect().right,
      )
    }
  } finally {
    close()
  }
})

test('saves a replacement for the selected login and masks it after submission', async () => {
  const save = vi.fn(async () => {})
  const { root, click, enter, close } = mount(save)
  try {
    await enter('input', 'user-b')
    await click('.item')
    await click('.edit')
    await enter('#replacement', 'new fixture')
    await click('.save')
    await nextTick()
    expect(save).toHaveBeenCalledWith('b', 'user-b', 'new fixture')
    expect(root.textContent).toContain('Changes saved.')
    expect(root.textContent).not.toContain('new fixture')
    expect(root.querySelector('#replacement')).toBeNull()
  } finally {
    close()
  }
})

test('a renamed login remains selected beyond the first batch after its filter clears', async () => {
  const ids = Array.from({ length: 101 }, (_, i) => String(i).padStart(3, '0'))
  const { root, rows, click, enter, close } = mount(async (id, username) => {
    rows.value = rows.value.map((row) => (row.id === id ? { ...row, username } : row))
  }, ids)
  try {
    await enter('input', 'user-100')
    await click('.item')
    await click('.edit')
    await enter('form input', 'renamed')
    await click('.save')
    await nextTick()
    expect(root.querySelector<HTMLInputElement>('input')!.value).toBe('')
    expect(root.querySelector('[aria-current=true]')?.textContent).toContain('renamed')
    await click('.back')
    expect(document.activeElement).toBe(root.querySelector('[aria-current=true]'))
  } finally {
    close()
  }
})

test('edits the selected login, discards cancelled drafts and blocks stale retries', async () => {
  const save = vi.fn(async () => {
    throw new SyncConflictError()
  })
  const { root, click, enter, close } = mount(save)
  try {
    await click('.item')
    await click('.edit')
    await enter('#replacement', 'draft')
    await click('.actions button')
    await click('.edit')
    expect(root.querySelector<HTMLInputElement>('#replacement')!.value).toBe('')
    await enter('form input', 'new user')
    await click('.save')
    await nextTick()
    expect(save).toHaveBeenCalledWith('a', 'new user', 'sample-a')
    expect(root.textContent).toContain('Firefox Sync changed')
    expect(root.querySelector<HTMLButtonElement>('.save')!.disabled).toBe(true)
  } finally {
    close()
  }
})
