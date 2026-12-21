import { expect, onTestFinished, test, vi } from 'vitest'
import { sample, sampleZen } from '../../../src/client/bookmark-sample.js'
import type { WriteResult } from '../../../packages/client/index'
import { controller, type LibraryState } from '../../../src/client/library/controller'
import type { zenChanges } from '../../../src/client/zen-source'

async function library(zenOnly: boolean, abortAfterPin = false) {
  const owner = new AbortController()
  onTestFinished(() => owner.abort())
  const open = sample()
  const api = await open()
  const loadZen = sampleZen()
  const save = vi.fn(async (changes: ReturnType<typeof zenChanges>): Promise<WriteResult> => {
    const result = await (await loadZen()).save(changes)
    if (result.status !== 'committed') throw Error('Sample pin failed')
    if (abortAfterPin) owner.abort()
    return { status: result.status, id: result.id }
  })
  const readSpaces = vi.fn(async () => ({ ...(await loadZen()), save }))
  const source = {
    zenOnly,
    open,
    loadZen: readSpaces,
    async load() {
      return { api, rows: api.scan(), unreadable: 0, hasZen: true }
    },
  }
  let state!: LibraryState
  const actions = controller(source, owner.signal, (view) => {
    expect(owner.signal.aborted).toBe(false)
    state = view.state
  })
  return { owner, api, save, actions, state: () => state, open, loadZen, readSpaces }
}

test.each(['conflict', 'abort'])('saving a Zen tab before a close: %s', async (scenario) => {
  const { owner, api, save: close, actions, state, open, loadZen, readSpaces } = await library(true)
  close.mockResolvedValue({ status: 'conflict' })
  const create = api.create
  api.create = async (input) => {
    const result = await create(input)
    if (scenario === 'abort') owner.abort()
    else {
      // A newer revision arriving during the save must not authorize the close.
      const newer = vi.fn<typeof close>().mockResolvedValue({ status: 'committed', id: 'fonts' })
      readSpaces.mockResolvedValueOnce({ ...(await loadZen()), save: newer })
      await actions.loadSpaces()
    }
    return result
  }
  await actions.reload()
  await actions.loadDestinations()
  const url = 'https://fonts.google.com/'
  await actions.reload({
    type: 'add',
    fromZen: true,
    parentId: 'unfiled',
    fields: { title: 'Google Fonts', url },
    closeTab: 'fonts',
  })

  const saved = [...(await open()).scan()].filter(
    ({ value }) => value.kind === 'bookmark' && value.url === url,
  )
  expect(saved).toHaveLength(1)
  expect((await loadZen()).records.get('fonts')).toMatchObject({ kind: 'tab' })
  expect(close).toHaveBeenCalledTimes(scenario === 'abort' ? 0 : 1)
  if (scenario === 'conflict') {
    expect(state().status).toContain('Saved to Other Bookmarks. Couldn’t confirm the tab closed.')
    expect(state()).toMatchObject({ busy: false, feedback: '', zenId: 'work' })
  }
})

test.each(['unknown', 'abort'])('pinning before removing a bookmark: %s', async (scenario) => {
  const { api, actions, state, open, loadZen } = await library(false, scenario === 'abort')
  const remove = vi.fn(async () => ({ status: 'unknown' as const }))
  api.delete = remove
  await actions.reload()
  await actions.loadSpaces()
  const item = [...state().items.values()].find((row) => row.title === 'Internet Archive')!
  await actions.saveZen({ type: 'add', parent: 'work', title: item.title, url: item.url! }, item.id)

  const studio = (await loadZen()).spaces.find((space) => space.id === 'work')!
  expect(studio.entries.filter((tab) => tab.url === item.url && tab.pinned)).toHaveLength(1)
  expect([...(await open()).scan()].find((row) => row.id === item.id)?.value.kind).toBe('bookmark')
  expect(remove).toHaveBeenCalledTimes(scenario === 'abort' ? 0 : 1)
  if (scenario === 'unknown') {
    expect(state().status).toContain(
      'Pinned in Studio. Check whether the original bookmark was removed.',
    )
    expect(state()).toMatchObject({ busy: false, feedback: '' })
  }
})
