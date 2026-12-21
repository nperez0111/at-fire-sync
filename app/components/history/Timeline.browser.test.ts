import { expect, test } from 'vitest'
import { createApp, nextTick } from 'vue'
import Timeline from './Timeline.vue'

const date = new Date(2026, 6, 10, 12).getTime() * 1000
function record(id: string, histUri: string, dates: number[]) {
  return {
    id,
    value: { id, title: 'Trip notes', histUri, visits: dates.map((date) => ({ date, type: 1 })) },
  }
}

test('keeps partial results and retries the failed page without duplicating visits', async () => {
  const root = document.createElement('div')
  let attempts = 0
  const app = createApp(Timeline, {
    signal: new AbortController().signal,
    first: { records: [record('a', 'https://a.example', [date])], next: 'more' },
    page: async (cursor: string) => {
      if (!attempts++) throw new Error('offline')
      return { records: [record(cursor, 'https://b.example', [date + 1000])] }
    },
  })
  app.mount(root)
  try {
    await nextTick()
    await nextTick()
    expect(root.textContent).toContain('Partial results')
    expect(root.querySelectorAll('li')).toHaveLength(1)
    root.querySelector<HTMLButtonElement>('[role=alert] button')!.click()
    await nextTick()
    await nextTick()
    expect(root.querySelectorAll('li')).toHaveLength(2)
    expect(root.querySelector('[role=alert]')).toBeNull()
  } finally {
    app.unmount()
  }
})

test('orders visits across pages and combines title, URL, site and local date filters', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(Timeline, {
    signal: new AbortController().signal,
    first: {
      records: [
        record('a', 'https://a.example/maps', [date - 86400000000, date + 2]),
        record('b', 'javascript:alert(1)', [date]),
        { id: 'c', value: { deleted: true } },
      ],
      next: 'older',
    },
    page: async (cursor: string) => ({
      records: [record(cursor, 'https://b.example/maps', [date + 1])],
    }),
  })
  app.mount(root)
  try {
    await nextTick()
    await nextTick()
    const sites = () =>
      [...root.querySelectorAll('li a')].map((link) => (link as HTMLAnchorElement).hostname)
    expect(sites()).toEqual(['a.example', 'b.example', 'a.example'])
    expect(root.querySelector('.skipped')?.textContent).toContain(
      '1 history entry couldn’t be displayed.',
    )
    const search = root.querySelector<HTMLInputElement>('input[type=search]')!
    search.focus()
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect(document.activeElement).toBe(root.querySelector('li a'))
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))
    expect(document.activeElement).toBe(search)
    expect(root.querySelectorAll('ul')).toHaveLength(2)
    expect(root.querySelector('li a')?.getAttribute('rel')).toContain('noreferrer')
    async function enter(type: string, value: string) {
      const input = root.querySelector<HTMLInputElement>(`input[type=${type}]`)!
      input.value = value
      input.dispatchEvent(new Event('input'))
      await nextTick()
    }
    await enter('search', 'TRIP /maps')
    await enter('date', '2026-07-10')
    expect(sites()).toEqual(['a.example', 'b.example'])
    root.querySelector<HTMLButtonElement>('li button')!.click()
    await nextTick()
    expect(sites()).toEqual(['a.example'])
    await enter('search', 'b.example')
    expect(root.textContent).toContain('No matching visits')
    root.querySelector<HTMLButtonElement>('.summary button:last-child')!.click()
    await nextTick()
    expect(sites()).toHaveLength(3)
    const unique = root.querySelector<HTMLInputElement>('input[type=checkbox]')!
    unique.checked = true
    unique.dispatchEvent(new Event('change'))
    await nextTick()
    expect(sites()).toEqual(['a.example', 'b.example'])
    expect(root.querySelectorAll('ul')).toHaveLength(1)
    await enter('date', '2026-07-09')
    expect(sites()).toEqual(['a.example'])
    await enter('search', 'TRIP /maps')
    expect(sites()).toEqual(['a.example'])
    await enter('search', 'b.example')
    expect(sites()).toEqual([])
    expect(root.querySelector('[role=status]')?.textContent).toContain('0 pages')
    expect(root.textContent).toContain('No matching visits')
    root.querySelector<HTMLButtonElement>('.summary button:last-child')!.click()
    await nextTick()
    expect(document.activeElement).toBe(root.querySelector('input[type=search]'))
    expect(root.querySelector<HTMLInputElement>('input[type=date]')!.value).toBe('')
    expect(unique.checked).toBe(false)
    expect(sites()).toHaveLength(3)
    unique.checked = true
    unique.dispatchEvent(new Event('change'))
    await nextTick()
    expect(root.querySelector('.summary button')?.textContent).toBe('Clear filters')
  } finally {
    app.unmount()
    root.remove()
  }
})

test('showing older visits moves focus to the first newly available link', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const dates = Array.from({ length: 101 }, (_, i) => date - i * 1000)
  const app = createApp(Timeline, {
    signal: new AbortController().signal,
    first: { records: [record('a', 'https://a.example', dates)] },
    page: async () => ({ records: [] }),
  })
  app.mount(root)
  try {
    const more = root.querySelector<HTMLButtonElement>('.more')!
    more.focus()
    more.click()
    await nextTick()
    expect(root.querySelectorAll('li a')).toHaveLength(101)
    expect(document.activeElement).toBe(root.querySelectorAll('li a')[100])
    expect(root.querySelector('.more')).toBeNull()
    // Leave room above the collection for the mobile workspace header.
    root.style.paddingTop = '60px'
    window.scrollTo(0, 100)
    root.querySelector<HTMLButtonElement>('.top')!.click()
    expect(window.scrollY).toBe(0)
    expect(document.activeElement).toBe(root.querySelector('input[type=search]'))
  } finally {
    app.unmount()
    root.remove()
  }
})
