import { expect, onTestFinished, test, vi } from 'vitest'
import { createSession } from '../../../src/client/library/session'
import { snapshotVersion } from '../../../src/client/library/local'
import type { LibraryView } from '../../../src/client/library/controller'
import type { PreparedUnlock } from '../../../src/client/library-unlock'

// Keep the real session, preview decoder, mounted readers and transport.
// The fake key counts Firefox decryptions independently of the network.
async function library(trusted = true) {
  const owner = new AbortController()
  const entry = history.state
  const options = { zenOnly: false }
  let view: LibraryView | undefined
  const session = createSession(
    options,
    (next) => {
      view = next
    },
    () => owner.abort(),
  )
  const keys = { id: 'keys', modified: 1, payload: 'bundle' }
  const bookmark = { id: 'toolbar', modified: 1, payload: 'toolbar' }
  const space = { id: 'office', modified: 1, payload: 'Office' }
  const read = vi.fn(async (collection: string) => {
    const row = collection === 'spaces' ? space : bookmark
    return {
      version: snapshotVersion,
      collection,
      count: 1,
      modified: row.modified,
      crypto: 1,
      meta: null,
      hasZen: true,
      records: [{ ...row }],
      keys: { ...keys },
    }
  })
  const decrypt = vi.fn(async (name: string, row: typeof space) => {
    return name === 'spaces'
      ? { id: row.id, kind: 'space', data: { name: row.payload, children: [] } }
      : { id: row.id, type: 'folder', parentid: 'places', title: 'Toolbar', children: [] }
  })
  const prepared: PreparedUnlock = {
    did: 'test',
    binding: 'test',
    proof: 'test',
    root: {
      keyId: 'test',
      decryptCrypto: async () => {
        throw Error('Unexpected raw decrypt')
      },
      openKeys: async () => ({
        decrypt,
        encrypt: async () => {
          throw Error('Unexpected write')
        },
      }),
    },
    cache: trusted ? { read, write: async () => {} } : undefined,
  }
  const paths: string[] = []
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    expect(init.method).toBe('GET')
    const url = path.split('?')[0]!
    paths.push(url)
    if (url.endsWith('/info/collections'))
      return Response.json(
        { crypto: 1, bookmarks: 1, spaces: space.modified },
        {
          headers: { 'X-AT-Sync-Revision': 'one', 'X-Bookmark-Count': '1', 'X-Zen-Count': '1' },
        },
      )
    if (url.endsWith('/storage/crypto')) return Response.json([keys])
    if (url.endsWith('/storage/bookmarks')) return Response.json([bookmark])
    if (url.endsWith('/storage/spaces')) return Response.json([space])
    throw Error('Unexpected request')
  })
  onTestFinished(() => {
    owner.abort()
    session.lock()
    history.replaceState(entry, '')
    vi.unstubAllGlobals()
  })
  async function switchTo(zenOnly: boolean) {
    options.zenOnly = zenOnly
    await session.switchView()
    return session.adopt(prepared, owner.signal)
  }
  async function live() {
    await session.open(prepared, owner.signal)
    session.confirm()
  }
  await session.open(prepared, owner.signal)
  return { session, owner, space, keys, paths, read, decrypt, switchTo, live, view: () => view }
}

test('only the requested collection is decoded, once per view including live verification', async () => {
  const app = await library()
  app.session.confirm()
  expect(app.decrypt.mock.calls.map(([name]) => name)).toEqual(['bookmarks'])
  for (const zen of [true, false, true]) {
    const start = app.read.mock.calls.length
    expect(await app.switchTo(zen)).toBe(true)
    expect(app.view()?.state.preview).toBe(true)
    const actions = app.view()?.actions
    await app.live()
    expect(app.view()?.actions).toBe(actions)
    expect(app.view()?.state.preview).toBe(false)
    expect(app.read.mock.calls.slice(start).map(([name]) => name)).toEqual([
      zen ? 'spaces' : 'bookmarks',
    ])
  }
  expect(app.decrypt.mock.calls.map(([name]) => name)).toEqual([
    'bookmarks',
    'spaces',
    'bookmarks',
    'spaces',
  ])
  expect(app.paths.filter((path) => path.endsWith('/storage/crypto'))).toHaveLength(4)
  expect(app.paths.filter((path) => path.endsWith('/storage/spaces'))).toHaveLength(0)
  app.owner.abort()
  expect(app.view()).toBeUndefined()
  expect(await app.switchTo(true)).toBe(false)
})

test('a stalled switch preview cannot hold up the live read or replace it later', async () => {
  const app = await library()
  app.session.confirm()
  const wait = Promise.withResolvers<never>()
  app.read.mockReturnValueOnce(wait.promise)
  const switched = app.switchTo(true)
  await app.live()
  expect(await switched).toBe(false)
  expect(app.view()?.state.zen?.spaces[0]?.label).toBe('Office')
  wait.reject(Error('Late storage failure'))
  await new Promise(requestAnimationFrame)
  expect(app.view()?.state.ready).toBe(true)
  expect(app.view()?.state.preview).toBeFalsy()
})

test('a save attempt suppresses stale switch previews', async () => {
  const app = await library()
  app.session.confirm()
  expect(await app.switchTo(true)).toBe(true)
  await app.live()
  const before = app.decrypt.mock.calls.length
  await app
    .view()!
    .actions.saveZen({ type: 'add', parent: 'office', title: 'Link', url: 'https://example.org/' })
  expect(await app.switchTo(false)).toBe(false)
  await app.live()
  expect(app.decrypt.mock.calls.length).toBeGreaterThan(before)
  expect(await app.switchTo(true)).toBe(false)
})

test('temporary access uses live reads only without exposing cached previews', async () => {
  const app = await library(false)
  app.session.confirm()
  for (const zen of [true, false, true]) {
    expect(await app.switchTo(zen)).toBe(false)
    await app.live()
  }
  expect(app.read).not.toHaveBeenCalled()
  expect(app.decrypt).toHaveBeenCalledTimes(4)
  expect(app.paths.filter((path) => path.endsWith('/info/collections'))).toHaveLength(4)
})
