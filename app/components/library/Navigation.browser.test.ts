import { expect, test, vi } from 'vitest'
import { poll } from '../../../test/support/poll'
import { sample } from '../../../src/client/bookmark-sample.js'
import { controller, type LibraryState } from '../../../src/client/library/controller'

function bookmarks() {
  const open = sample()
  return {
    demo: false,
    open,
    async loadZen() {
      throw Error('Unexpected Zen request')
    },
    async load() {
      const api = await open()
      return { api, rows: api.scan(), unreadable: 0, hasZen: false }
    },
  }
}

test('Back to a pending Overview preserves Forward even during library interaction and late unlock', async () => {
  const owner = new AbortController()
  const initial = { url: location.href, state: history.state }
  try {
    history.replaceState({ position: 0 }, '', '/settings')
    history.pushState({ position: 1 }, '', '/bookmarks')
    const actions = controller(bookmarks(), owner.signal, () => {})
    await actions.reload()
    const original = history.state
    expect(original.view).toBeTruthy()
    history.back()
    await poll(() => expect(location.pathname).toBe('/settings'))
    // The router is still waiting for the Overview model.
    actions.go('toolbar')
    actions.search('weekend')
    const late = new AbortController()
    try {
      controller(bookmarks(), late.signal, () => {})
      expect(history.state).toEqual({ position: 0 })
    } finally {
      late.abort()
    }
    history.forward()
    await poll(() => expect(location.pathname).toBe('/bookmarks'))
    expect(history.state).toEqual(original)
    actions.go('menu')
    expect(history.state.position).toBe(2)
  } finally {
    owner.abort()
    history.replaceState(initial.state, '', initial.url)
  }
})

test('cached rows allow navigation but cannot open editors, reload, or transfer records', async () => {
  const owner = new AbortController()
  const source = bookmarks()
  const rows = [...(await source.open()).scan()].map((row) => ({ ...row, modified: 1 }))
  const load = vi.fn(source.load)
  const loadZen = vi.fn(source.loadZen)
  const open = vi.fn(source.open)
  let state!: LibraryState
  try {
    const actions = controller(
      { load, loadZen, open },
      owner.signal,
      (view) => {
        state = view.state
      },
      undefined,
      { zenOnly: false, rows, unreadable: 0, hasZen: true },
    )
    actions.go('toolbar')
    const item = state.items.get('toolbar')!
    actions.editor('bookmark')
    actions.show('editor', 'New')
    actions.popup(document.body, 'Edit', { item })
    actions.sendToZen(item)
    await actions.loadDestinations()
    await actions.loadSpaces()
    await actions.reload({ type: 'delete', id: 'toolbar' })
    await actions.saveZen({ type: 'close', id: 'tab' })
    expect(state.folder).toBe('toolbar')
    expect(state.overlay).toBeUndefined()
    expect(state.items.get('toolbar')).toBe(item)
    expect(load).not.toHaveBeenCalled()
    expect(loadZen).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    const promote = await actions.preparePromotion()
    owner.abort()
    promote()
    expect(state.items.size).toBe(0)
  } finally {
    owner.abort()
  }
})

test('the slash shortcut waits for the search field to mount after unlock', async () => {
  const owner = new AbortController()
  const field = document.createElement('input')
  field.id = 'find'
  const slash = () =>
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }),
    )
  try {
    await controller(bookmarks(), owner.signal, () => {}).reload()
    expect(slash()).toBe(true)
    document.body.append(field)
    expect(slash()).toBe(false)
    expect(document.activeElement).toBe(field)
  } finally {
    owner.abort()
    field.remove()
  }
})

test('creating from Bookmarks opens the destination and tracks the folder through edits and deletion', async () => {
  const owner = new AbortController()
  let state!: LibraryState
  const actions = controller(bookmarks(), owner.signal, (view) => {
    state = view.state
  })
  try {
    await actions.reload()
    expect(state.folder).toBe('root')
    expect(state.items.has('root')).toBe(false)
    await actions.reload({ type: 'add', parentId: 'unfiled', fields: { title: 'Weekend' } })
    expect(state.folder).toBe('unfiled')
    const id = state.reveal!
    expect(state.items.get(id)?.title).toBe('Weekend')
    actions.go('root')
    actions.search('weekend')
    await actions.reload({ type: 'edit', id, fields: { title: 'Trip' } })
    expect(state.query).toBe('')
    expect(state.items.get(id)?.title).toBe('Trip')
    expect(state.folder).toBe('unfiled')
    await actions.reload({ type: 'move', id, parentId: 'menu' })
    expect(state.folder).toBe('menu')
    expect(state.items.get('menu')?.children).toContain(id)
    actions.go(id)
    await actions.reload({ type: 'delete', id })
    expect(state.folder).toBe('menu')
    expect(state.items.has(id)).toBe(false)
    actions.go()
    expect(state.folder).toBeUndefined()
    actions.go(id)
    expect(state.folder).toBe('root')
  } finally {
    owner.abort()
  }
})
