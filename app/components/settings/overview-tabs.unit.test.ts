import { expect, test } from 'vitest'
import {
  batch,
  matchingTabs,
  tabCount,
  tabPages,
  tabPreview,
  visibleDevices,
} from './overview-tabs.ts'

test('searches past both preview limits by title and domain only', () => {
  const groups = Array.from({ length: 8 }, (_, index) => ({
    name: `Phone ${index}`,
    tabs: Array.from({ length: 12 }, (_, i) => ({
      title: i === 11 ? 'Train times' : 'Map',
      site: index > 5 ? 'rail.example' : 'city.example',
      href: 'https://city.example/private',
    })),
  }))
  const matches = matchingTabs(groups, '  RAIL.ex   train  ')
  expect(matches.map((group) => group.name)).toEqual(['Phone 6', 'Phone 7'])
  expect(matches[0].tabs).toEqual([groups[6].tabs[11]])
  expect(matchingTabs(groups, 'private')).toEqual([])
  expect(matchingTabs(groups, 'phone')).toEqual([])
  expect(matchingTabs(groups, '  ')).toBe(groups)
  expect(groups[6].tabs).toHaveLength(12)
})

test('only projects current web pages and sanitized device labels', () => {
  const preview = tabPreview({
    records: [
      {
        id: 'opaque',
        value: {
          id: 'opaque',
          clientName: '  My\u202e   phone ',
          tabs: [
            { urlHistory: ['javascript:void(0)', 'https://previous.example/'] },
            { urlHistory: ['https://user:pass@hidden.example/'] },
            { urlHistory: ['file:///private'] },
            { urlHistory: ['http://news.example/'], lastUsed: 1 },
            {
              title: 'Recent',
              urlHistory: ['https://docs.example/page', 'https://previous.example/'],
              icon: 'https://tracker.example/',
              lastUsed: '20',
            },
          ],
        },
      },
    ],
  })
  expect(preview.hidden).toBe(true)
  expect(preview.groups).toEqual([
    {
      name: 'My phone',
      tabs: [
        { title: 'Recent', href: 'https://docs.example/page', site: 'docs.example' },
        { title: 'news.example', href: 'http://news.example/', site: 'news.example' },
      ],
    },
  ])
})

test('preserves long titles for visual ellipsis and full accessible link text', () => {
  const title = 'Travel planning '.repeat(7) + 'booking confirmation'
  const tabs = [{ title: `\u202e${title}`, urlHistory: ['https://example.org/'] }]
  const page = tabPreview({ records: [{ id: 'a', value: { id: 'a', tabs } }] })
  expect(page.groups[0].tabs[0].title).toBe(title)
  expect(tabCount({ ...page, number: 1 })).toBe('1 tab')
  expect(tabCount({ ...page, number: 1, next: 'more' })).toBe('1 tab on this page')
  expect(tabCount({ ...page, number: 2 })).toBe('1 tab on this page')
})

test('distinguishes empty collections from unreadable or incomplete previews', () => {
  const records = [{ id: 'gone', value: { id: 'gone', deleted: true } }]
  expect(tabPreview({ records })).toEqual({
    groups: [],
    next: undefined,
    unreadable: false,
    hidden: false,
  })
  expect(tabPreview({ records, next: 'more' }).next).toBe('more')
  const broken = tabPreview({ records: [{ id: 'a', value: { id: 'b', tabs: [] } }] })
  expect(broken.unreadable).toBe(true)
  expect(broken.groups).toEqual([])
})

test('limits each device independently and keeps the most recently used tabs', () => {
  const tabs = Array.from({ length: 10 }, (_, lastUsed) => ({
    urlHistory: [`https://example.org/${lastUsed}`],
    lastUsed,
  }))
  const records = Array.from({ length: 8 }, (_, index) => {
    const id = String(index)
    return { id, value: { id, tabs, clientName: `Device ${index}` } }
  })
  const preview = tabPreview({ records })
  const initial = visibleDevices(preview.groups)
  expect(tabCount({ ...preview, number: 1 })).toBe('80 tabs · 8 devices')
  expect(tabCount({ ...preview, number: 2 })).toBe('80 tabs · 8 devices on this page')
  expect(initial).toHaveLength(6)
  expect(initial[5].tabs).toHaveLength(6)
  expect(initial[5].total).toBe(10)
  expect(initial[5].tabs[0].href).toBe('https://example.org/9')
  const expanded = visibleDevices(preview.groups, batch * 2, [batch * 2])
  expect(expanded).toHaveLength(8)
  expect(expanded[0].tabs).toHaveLength(10)
  expect(expanded[0].tabs[9].href).toBe('https://example.org/0')
  expect(expanded[7].tabs).toHaveLength(6)
})

test('reads only requested pages, retries the same cursor and navigates past hidden tabs', async () => {
  const calls: (string | undefined)[] = []
  const load = tabPages(async (cursor) => {
    calls.push(cursor)
    if (calls.length === 2) throw new Error('offline')
    if (!cursor) return { records: [], next: 'middle' }
    const urlHistory = cursor === 'middle' ? ['about:blank'] : ['https://last.example/']
    const value = { id: 'tab', clientName: 'Phone', tabs: [{ urlHistory }] }
    return {
      records: [{ id: value.id, value }],
      next: cursor === 'middle' ? 'last' : undefined,
    }
  }, new AbortController().signal)
  expect((await load('first')).next).toBe('middle')
  expect(calls).toEqual([undefined])
  await expect(load('next')).rejects.toThrow('offline')
  const middle = await load('next')
  expect(middle).toMatchObject({ number: 2, groups: [], hidden: true, next: 'last' })
  const last = await load('next')
  expect(last.number).toBe(3)
  expect(last.groups[0].tabs[0].site).toBe('last.example')
  expect(last.next).toBeUndefined()
  await expect(load('next')).rejects.toThrow(RangeError)
  expect((await load('previous')).number).toBe(2)
  expect((await load('previous')).number).toBe(1)
  expect(calls).toEqual([undefined, 'middle', 'middle', 'last', 'middle', undefined])
})

test('drops late page results and blocks subsequent reads after lock', async () => {
  const controller = new AbortController()
  let reads = 0
  const load = tabPages(async () => {
    reads++
    if (reads === 2) controller.abort()
    return { records: [], next: 'more' }
  }, controller.signal)
  await load('first')
  await expect(load('next')).rejects.toMatchObject({ name: 'AbortError' })
  await expect(load('previous')).rejects.toMatchObject({ name: 'AbortError' })
  expect(reads).toBe(2)
})
