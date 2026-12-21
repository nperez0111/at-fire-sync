import assert from 'node:assert/strict'
import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import { afterEach, test, vi } from 'vitest'
import type { LibraryView } from '../../../src/client/library/controller.ts'
import { createSession } from '../../../src/client/library/session.js'
import { prepareUnlock } from '../../../src/client/library-unlock.ts'
import { zenSource } from '../../../src/client/zen-source.ts'

const root = randomBytes(64)
const saved = '1700000000000-' + root.toString('base64url')
const key = randomBytes(64)
const id = 'example_link'

function seal(key: Buffer, value: { id: string; [field: string]: unknown }) {
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]).toString(
    'base64',
  )
  const hmac = createHmac('sha256', key.subarray(32)).update(ciphertext).digest('hex')
  return {
    id: value.id,
    modified: 1,
    payload: JSON.stringify({ ciphertext, hmac, IV: iv.toString('base64') }),
  }
}

const keys = seal(root, {
  id: 'keys',
  default: [key.subarray(0, 32).toString('base64'), key.subarray(32).toString('base64')],
})
const bookmark = seal(key, {
  id,
  type: 'bookmark',
  parentid: 'toolbar',
  title: 'Private',
  bmkUri: 'https://example.org/',
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function open(zenOnly = false) {
  const requests: string[] = []
  const owner = new AbortController()
  let reason = ''
  let spaceName = 'Work'
  let modified = 1
  const browser = new EventTarget()
  const tab = Object.assign(new EventTarget(), { hidden: false, querySelector: () => null })
  vi.stubGlobal('document', tab)
  vi.stubGlobal('addEventListener', browser.addEventListener.bind(browser))
  vi.stubGlobal('matchMedia', () => new EventTarget())
  vi.stubGlobal('history', { replaceState() {} })
  vi.stubGlobal('scrollY', 0)
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const scope = new Headers(init.headers).get('x-bookmark-library')
    requests.push(`${scope}:${path.split('?')[0]}`)
    switch (path.split('?')[0]) {
      case '/api/bookmarks/info/collections':
        return Response.json(
          scope === 'zen' ? { crypto: 1, spaces: modified } : { crypto: 1, bookmarks: 1 },
          { headers: { 'X-AT-Sync-Revision': 'one', 'X-Bookmark-Count': '2', 'X-Zen-Count': '2' } },
        )
      case '/api/bookmarks/storage/crypto':
        return Response.json([keys])
      case '/api/bookmarks/storage/bookmarks':
        return Response.json([
          bookmark,
          seal(key, {
            id: 'toolbar',
            type: 'folder',
            title: 'Toolbar',
            parentid: 'places',
            children: [id],
          }),
        ])
      case '/api/bookmarks/storage/spaces':
        return Response.json([
          {
            ...seal(key, {
              id: 'work',
              kind: 'space',
              data: { name: spaceName, children: ['tab'] },
            }),
            modified,
          },
          ...(path.includes('newer=')
            ? []
            : [
                seal(key, {
                  id: 'tab',
                  kind: 'tab',
                  data: { tabId: 'tab', workspaceUuid: 'work', url: 'https://example.org/' },
                }),
              ]),
        ])
      default:
        throw Error('Unexpected request')
    }
  })
  let view: LibraryView | undefined
  const session = createSession(
    { zenOnly },
    (next?: LibraryView) => {
      view = next
    },
    (message: string) => {
      reason = message
      owner.abort()
    },
  )
  const account = { did: 'did:plc:abcdefghijklmnopqrstuvwx', binding: 'original' }
  const prepared = await prepareUnlock(account, saved, owner.signal)
  await session.open(prepared, owner.signal)
  if (!zenOnly) assert.equal(view!.state.items?.get(id)?.title, 'Private')
  return {
    owner,
    prepared,
    session,
    view: () => view!,
    reason: () => reason,
    requests,
    rename: () => {
      modified++
      spaceName = 'Updated'
    },
  }
}

test('a replacement unlock owns its own bookmark cache and lock signal', async () => {
  const { session, owner, prepared, requests, view } = await open()
  const replacement = new AbortController()
  try {
    const scans = () => requests.filter((path) => path.endsWith('/storage/bookmarks')).length
    await view().actions.reload()
    assert.equal(scans(), 1)
    await session.open(prepared, replacement.signal)
    owner.abort()
    assert.equal(view().state.items.get(id)?.title, 'Private')
    assert.equal(scans(), 2)
    replacement.abort()
    assert.equal(view(), undefined)
  } finally {
    session.dispose()
  }
})

test('Zen opens and refreshes the latest spaces without reading bookmarks until a destination is needed', async () => {
  const { owner, view, requests, rename } = await open(true)
  try {
    assert.equal(view().state.folder, 'live')
    assert.equal(view().state.zen?.spaces[0]?.label, 'Work')
    await view().actions.reload()
    assert.equal(requests.filter((path) => path.endsWith('/storage/spaces')).length, 1)
    rename()
    await view().actions.reload()
    assert.equal(view().state.zen?.spaces[0]?.label, 'Updated')
    assert.equal(view().state.zen?.spaces[0]?.entries[0]?.id, 'tab')
    assert.ok(
      requests.every((path) => path.startsWith('zen:') && !path.includes('/storage/bookmarks')),
    )
    await view().actions.loadDestinations()
    assert.equal(view().state.items.get('toolbar')?.kind, 'folder')
    assert.equal(view().state.items.has(id), false)
    assert.equal(view().state.folder, 'live')
    assert.ok(requests.includes('1:/api/bookmarks/storage/bookmarks'))
  } finally {
    owner.abort()
  }
  assert.equal(view(), undefined)
})

test('Zen discards conflicting delta pages, then notices expiry and dependency changes', async () => {
  const { root } = await prepareUnlock(
    { did: 'test', binding: 'test' },
    saved,
    new AbortController().signal,
  )
  let modified = 1
  let count = 2
  let meta = 1
  let crypto = 1
  let revision = 0
  const pages: (string | null)[] = []
  const writes: unknown[] = []
  const load = zenSource(
    {
      did: 'test',
      keyId: root.keyId,
      async request(path, init) {
        assert.equal(init.method, 'GET')
        if (path === '/info/collections')
          return Response.json(
            { spaces: modified, meta, crypto },
            {
              headers: { 'X-AT-Sync-Revision': String(++revision), 'X-Zen-Count': String(count) },
            },
          )
        const query = new URL(path, 'https://example.org').searchParams
        assert.equal(query.get('revision'), String(revision))
        if (path.startsWith('/storage/crypto?')) return Response.json([keys])
        pages.push(query.get('newer'))
        if (modified === 2) {
          if (query.has('offset')) {
            modified++
            return new Response(null, { status: 412 })
          }
          return Response.json([{ ...seal(key, { id: 'tab', deleted: true }), modified }], {
            headers: { 'X-Weave-Next-Offset': '1' },
          })
        }
        const work = {
          ...seal(key, {
            id: 'work',
            kind: 'space',
            data: { name: String(modified), children: ['tab'] },
          }),
          modified,
        }
        if (query.has('newer') || count === 1) return Response.json([work])
        const tab = seal(key, { id: 'tab', kind: 'tab', data: { tabId: 'tab' } })
        if (query.has('offset')) return Response.json([tab])
        return Response.json([work, tab])
      },
    },
    root,
    new AbortController().signal,
    {
      async read() {
        return undefined
      },
      async write(_name, value) {
        writes.push(value)
        throw Error('Quota')
      },
    },
  )
  await load()
  modified++
  const refreshed = await load()
  assert.deepEqual(pages.splice(0), [null, '1', '1', '1', null])
  assert.equal(writes.length, 2)
  assert.equal(refreshed.spaces[0].label, '3')
  assert.equal(refreshed.spaces[0].entries[0].id, 'tab')
  count--
  assert.equal((await load()).records.has('tab'), false)
  meta++
  await load()
  crypto++
  await load()
  modified = 1
  await load()
  assert.deepEqual(pages, [null, null, null, null])
})

test('Zen distinguishes a missing collection, an empty sync and a failed refresh', async () => {
  const { owner, view } = await open(true)
  try {
    for (const missing of [true, false]) {
      vi.stubGlobal('fetch', async () =>
        Response.json(missing ? {} : { spaces: 1 }, {
          headers: { 'X-AT-Sync-Revision': 'two', 'X-Zen-Count': '0' },
        }),
      )
      await view().actions.reload()
      assert.equal(view().state.zen?.missing, missing)
      assert.equal(view().state.zen?.spaces.length, 0)
      assert.equal(view().state.zenError, '')
    }
    vi.stubGlobal('fetch', async () => new Response('private', { status: 503 }))
    await view().actions.reload()
    assert.equal(view().state.zen, undefined)
    assert.match(view().state.zenError ?? '', /Couldn’t load/)
  } finally {
    owner.abort()
  }
})

test('a failed bookmark save leaves Zen open without sending a close request', async () => {
  const { owner, view } = await open(true)
  try {
    await view().actions.loadDestinations()
    const calls: string[] = []
    vi.stubGlobal('fetch', async (path: string) => {
      calls.push(path.split('?')[0])
      throw new TypeError('Lost receipt')
    })
    await view().actions.reload({
      type: 'add',
      parentId: 'toolbar',
      fields: { title: 'Link', url: 'https://example.org/' },
      closeTab: 'tab',
    })
    assert.deepEqual(calls, ['/api/bookmarks/storage/bookmarks'])
    assert.match(view().state.status ?? '', /unconfirmed/)
    assert.equal(view().state.zenId, 'work')
    assert.equal(view().state.busy, false)
  } finally {
    owner.abort()
  }
})

test('a rejected authority check invalidates the unlock panel and clears private data', async () => {
  const { view, reason } = await open()
  vi.stubGlobal('fetch', async () => new Response(null, { status: 403 }))
  await view().actions.reload()
  assert.match(reason(), /sign-in changed/)
  assert.equal(view(), undefined)
})

test('a replaced or missing generation clears decrypted bookmarks and Zen on refresh', async () => {
  for (const zenOnly of [false, true]) {
    const { view, reason } = await open(zenOnly)
    const code = zenOnly ? 'missing_generation' : 'recovery_key_mismatch'
    vi.stubGlobal('fetch', async () => Response.json({ code }, { status: 409 }))
    await view().actions.reload()
    assert.match(reason(), zenOnly ? /generation/ : /saved key/)
    assert.equal(view(), undefined)
  }
})

test('a remote reset during a bookmark edit removes the optimistic view', async () => {
  const { view, reason } = await open()
  vi.stubGlobal('fetch', async (_path: string, init: RequestInit) => {
    assert.equal(init.method, 'POST')
    return Response.json({ code: 'reset_in_progress' }, { status: 409 })
  })
  await view().actions.reload({ type: 'edit', id, fields: { title: 'Edited title' } })
  assert.match(reason(), /reset page/)
  assert.equal(view(), undefined)
})

test('locking aborts a pending encrypted edit and a late response cannot restore the library', async () => {
  const { view, session } = await open()
  try {
    const sent = Promise.withResolvers<RequestInit>()
    const receipt = Promise.withResolvers<Response>()
    const request = vi.fn((_path: string, init: RequestInit) => {
      sent.resolve(init)
      return receipt.promise
    })
    vi.stubGlobal('fetch', request)
    const saving = view().actions.reload({ type: 'edit', id, fields: { title: 'Edited title' } })
    const init = await Promise.race([
      sent.promise,
      saving.then(() => assert.fail('Expected a pending edit')),
    ])
    assert.equal(init.method, 'POST')
    assert.doesNotMatch(String(init.body), /Edited title/)
    assert.equal(view().state.items.get(id)?.title, 'Edited title')
    session.lock()
    assert.equal(init.signal?.aborted, true)
    receipt.resolve(Response.json({ modified: 2, success: [id], failed: {} }))
    await saving
    assert.equal(view(), undefined)
    assert.equal(request.mock.calls.length, 1)
  } finally {
    session.dispose()
  }
})
