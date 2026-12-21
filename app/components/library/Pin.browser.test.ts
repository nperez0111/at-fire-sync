import { expect, test } from 'vitest'
import { sample } from '../../../src/client/bookmark-sample.js'
import { controller, type LibraryState } from '../../../src/client/library/controller'
import { zenLibrary, type zenChanges } from '../../../src/client/zen-source'

test.each(['offline', 'missing', 'changed URL', 'detached', 'incomplete', 'verified'])(
  'moving a bookmark to Zen when the refreshed pin is %s',
  async (scenario) => {
    const owner = new AbortController()
    const open = sample()
    const records = new Map<string, unknown>([
      ['work', { id: 'work', kind: 'space', data: { name: 'Work', children: ['folder'] } }],
      ['folder', { id: 'folder', kind: 'folder', data: { workspaceUuid: 'work', children: [] } }],
    ])
    let pinned = false
    const source = {
      demo: false,
      open,
      async load() {
        const api = await open()
        return { api, rows: api.scan(), unreadable: 0, hasZen: true }
      },
      async loadZen() {
        if (pinned && scenario === 'offline') throw Error('offline')
        return {
          ...zenLibrary(new Map(records), pinned && scenario === 'incomplete' ? 1 : 0),
          async save(changes: ReturnType<typeof zenChanges>) {
            for (const row of changes) records.set(row.id, row)
            const tab = changes[0]
            if ('deleted' in tab) throw Error('Expected a new tab')
            pinned = true
            if (scenario === 'missing') records.delete(tab.id)
            if (scenario === 'changed URL')
              records.set(tab.id, {
                ...tab,
                data: { ...tab.data, url: 'https://example.org/changed' },
              })
            if (scenario === 'detached')
              records.set('folder', {
                id: 'folder',
                kind: 'folder',
                data: { workspaceUuid: 'work', children: [] },
              })
            return { status: 'committed' as const, id: tab.id }
          },
        }
      },
    }
    let state!: LibraryState
    const actions = controller(source, owner.signal, (view) => {
      state = view.state
    })
    try {
      await actions.reload()
      const item = [...state.items.values()].find((item) => item.title === 'Internet Archive')!
      await actions.loadSpaces()
      await actions.saveZen(
        { type: 'add', url: item.url!, title: item.title, parent: 'folder' },
        item.id,
      )
      expect(pinned).toBe(true)
      expect(state.busy).toBe(false)
      if (scenario === 'verified') expect(state.status).toContain('removed from bookmarks')
      else {
        expect(state.status).toContain('bookmark was kept')
        expect(state.feedback).toBe('')
      }
      await actions.reload()
      expect(state.items.has(item.id)).toBe(scenario !== 'verified')
    } finally {
      owner.abort()
    }
  },
)
