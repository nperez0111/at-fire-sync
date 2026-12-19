import assert from 'node:assert/strict'
import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import { afterEach, test, vi } from 'vitest'
import type { LibraryView } from '../../../src/client/library/controller.ts'
import { createSession } from '../../../src/client/library/session.js'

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

async function open() {
  const browser = new EventTarget()
  const tab = Object.assign(new EventTarget(), { hidden: false, querySelector: () => null })
  vi.stubGlobal('document', tab)
  vi.stubGlobal('addEventListener', browser.addEventListener.bind(browser))
  vi.stubGlobal('matchMedia', () => new EventTarget())
  vi.stubGlobal('history', { replaceState() {} })
  vi.stubGlobal('scrollY', 0)
  vi.stubGlobal('fetch', async (path: string) => {
    switch (path.split('?')[0]) {
      case '/api/bookmarks/info/collections':
        return Response.json(
          { crypto: 1, bookmarks: 1 },
          { headers: { 'X-AT-Sync-Revision': 'one', 'X-Bookmark-Count': '1' } },
        )
      case '/api/bookmarks/storage/crypto':
        return Response.json([keys])
      case '/api/bookmarks/storage/bookmarks':
        return Response.json([bookmark])
      default:
        throw Error('Unexpected request')
    }
  })
  let view: LibraryView
  const session = createSession(
    { did: 'did:plc:abcdefghijklmnopqrstuvwx', accountBinding: 'original', keyId: undefined },
    (next: LibraryView) => {
      view = next
    },
  )
  await session.open(saved)
  assert.equal(view!.state.items?.get(id)?.title, 'Private')
  return { browser, tab, session, view: () => view }
}

test('a suspended tab expires before it can revalidate or display bookmarks again', async () => {
  vi.useFakeTimers()
  const { tab, view, session } = await open()
  try {
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    tab.hidden = true
    tab.dispatchEvent(new Event('visibilitychange'))
    // The suspended tab missed its timeout; only the wall clock advanced.
    vi.setSystemTime(Date.now() + 15 * 60 * 1000)
    tab.hidden = false
    tab.dispatchEvent(new Event('visibilitychange'))
    assert.match(view().state.status ?? '', /15 minutes/)
    assert.equal(view().state.items, undefined)
    assert.equal(request.mock.calls.length, 0)
  } finally {
    session.dispose()
  }
})

test('refocusing a still-visible window after sign-out clears the library without sending key proof', async () => {
  const { browser, view, session } = await open()
  try {
    const request = vi.fn(
      async (_path: string, _init: RequestInit) => new Response(null, { status: 403 }),
    )
    vi.stubGlobal('fetch', request)
    browser.dispatchEvent(new Event('focus'))
    await Promise.resolve()
    assert.match(view().state.status ?? '', /sign-in changed/)
    assert.equal(view().state.items, undefined)
    const [path, init] = request.mock.calls[0]
    assert.equal(path, '/api/bookmarks/session')
    assert.deepEqual(init.headers, { 'x-account-binding': 'original' })
    assert.equal(init.cache, 'no-store')
  } finally {
    session.dispose()
  }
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
    assert.equal(view().state.items, undefined)
    assert.equal(view().actions, undefined)
    assert.equal(request.mock.calls.length, 1)
  } finally {
    session.dispose()
  }
})
