import { expect, test } from 'vitest'
import { readZen, webLink } from '../src/client/zen.ts'

test('Zen joins tabs across pages in child order and keeps unlisted tabs accessible', async () => {
  const progress: number[] = []
  const row = (id: string, value: unknown) => ({ id, modified: 1, payload: JSON.stringify(value) })
  const tab = (id: string, data = {}) => row(id, { kind: 'tab', data })
  const { spaces, unreadable } = await readZen(
    {
      async page(name, options) {
        expect(name).toBe('spaces')
        if (!options?.cursor)
          return {
            items: [
              row('work', {
                kind: 'space',
                data: { name: 'Work', children: ['folder', 'b', 'gone', 'a', 'a'] },
              }),
              tab('a'),
              row('gone', { deleted: true }),
              tab('extra', { workspaceUuid: 'work' }),
            ],
            next: 'more',
          }
        expect(options.cursor).toBe('more')
        return {
          items: [
            row('folder', { kind: 'folder', data: { children: ['folder', 'nested'] } }),
            tab('nested', { staticLabel: 'Saved', title: 'Original' }),
            tab('b', { pinned: true }),
            tab('lost', { workspaceUuid: 'missing' }),
            { id: 'bad', payload: 'invalid', modified: 1 },
          ],
        }
      },
    },
    async (record) => JSON.parse(record.payload),
    new AbortController().signal,
    (count) => progress.push(count),
  )
  expect(progress).toEqual([4, 9])
  expect(unreadable).toBe(1)
  expect(spaces.map((s) => s.label)).toEqual(['Work', 'Unassigned'])
  expect(spaces[0].entries.map((t) => t.id)).toEqual(['folder', 'b', 'a', 'extra'])
  expect(spaces[0].entries[0].entries[0].label).toBe('Saved')
  expect(spaces[1].entries.map((t) => t.id)).toEqual(['lost'])
})

test('Zen layout and child lists position folders among pins independently of record order', async () => {
  const row = (id: string, kind: string, data = {}) => ({
    id,
    modified: 1,
    payload: JSON.stringify({ kind, data }),
  })
  const items = [
    row('second', 'space'),
    row('right', 'tab', { pinned: true }),
    row('folder', 'folder', { folderId: 'folder', children: ['plain', 'split', 'pin'] }),
    row('pin', 'tab', { pinned: true }),
    row('split', 'split', { tabs: ['y', 'x'] }),
    row('x', 'tab'),
    row('y', 'tab'),
    row('plain', 'tab'),
    row('nested', 'folder', {
      folderId: 'nested',
      parentFolderId: 'folder',
      workspaceUuid: 'first',
    }),
    row('first', 'space', { children: ['left', 'folder', 'right'] }),
    row('left', 'tab', { pinned: true }),
    row('layout', 'layout', { spaces: ['first', 'second'] }),
  ]
  const { spaces } = await readZen(
    { page: async () => ({ items }) },
    async (r) => JSON.parse(r.payload),
    new AbortController().signal,
    () => {},
  )
  expect(spaces.map((s) => s.id)).toEqual(['first', 'second'])
  expect(spaces[0].entries.filter((t) => t.pinned).map((t) => t.id)).toEqual([
    'left',
    'folder',
    'right',
  ])
  expect(spaces[0].entries[1].entries.map((t) => t.id)).toEqual([
    'plain',
    'y',
    'x',
    'pin',
    'nested',
  ])
})

test('workspace-less Essentials follow layout order in each matching container', async () => {
  const row = (id: string, kind: string, data = {}) => ({
    id,
    modified: 1,
    payload: JSON.stringify({ kind, data }),
  })
  const essential = (id: string, containerGuid: string) =>
    row(id, 'tab', { essential: true, pinned: true, workspaceUuid: null, containerGuid })
  const items = [
    essential('b', 'builtin-1'),
    essential('other', 'builtin-2'),
    essential('a', 'builtin-1'),
    essential('lost', 'missing'),
    row('one', 'space', { containerGuid: 'builtin-1' }),
    row('two', 'space', { containerGuid: 'builtin-2' }),
    row('three', 'space', { containerGuid: 'builtin-1' }),
    row('layout', 'layout', { essentials: { 'builtin-1': ['a', 'b'], 'builtin-2': ['other'] } }),
  ]
  const { spaces } = await readZen(
    { page: async () => ({ items }) },
    async (r) => JSON.parse(r.payload),
    new AbortController().signal,
    () => {},
  )
  expect(spaces.map((s) => [s.id, s.entries.map((t) => t.id)])).toEqual([
    ['one', ['a', 'b']],
    ['two', ['other']],
    ['three', ['a', 'b']],
    ['', ['lost']],
  ])
})

test('only web tabs can be opened', () => {
  expect(webLink('https://example.org/path')?.hostname).toBe('example.org')
  for (const address of [
    'about:config',
    'javascript:alert(1)',
    'data:text/html,test',
    '/settings',
    'file:///tmp',
  ]) {
    expect(webLink(address)).toBeUndefined()
  }
})
