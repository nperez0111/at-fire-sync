import { afterEach, expect, test, vi } from 'vitest'
import { derive } from './keys.js'
import { prepareUnlock, scopedOptions } from './library-unlock.ts'

const value = '1700000000000-' + 'A'.repeat(86)
const account = { did: 'did:plc:abcdefghijklmnopqrstuvwx', binding: 'original' }

afterEach(() => {
  vi.unstubAllGlobals()
})

test('denied access and confirmed reset lock without waiting for a stalled response body', async () => {
  const { signal } = new AbortController()
  const prepared = await prepareUnlock(account, value, signal)
  for (const status of [401, 403, 409]) {
    const response = new Response(new ReadableStream(), {
      status,
      headers: status === 409 ? { 'X-AT-Sync-Error': 'reset_in_progress' } : {},
    })
    vi.stubGlobal('fetch', async () => response)
    const lock = vi.fn()
    const storage = scopedOptions(prepared, 'zen', signal, lock)
    await expect(storage.request('/storage/spaces', { method: 'POST' })).rejects.toThrow(
      status === 409 ? /reset page/ : /sign-in changed/,
    )
    expect(lock).toHaveBeenCalledOnce()
    expect(response.bodyUsed).toBe(false)
  }
})

test('an old generation response cannot lock a replacement session while its JSON is pending', async () => {
  const owner = new AbortController()
  const prepared = await prepareUnlock(account, value, owner.signal)
  const lock = vi.fn()
  const storage = scopedOptions(prepared, { collection: 'notes' }, owner.signal, lock)
  const stream = new TransformStream()
  const writer = stream.writable.getWriter()
  vi.stubGlobal('fetch', async () => new Response(stream.readable, { status: 409 }))
  const pending = storage.request('/storage/notes', { method: 'GET' })
  await writer.write(new TextEncoder().encode('{"code":"reset_in_progress"}'))
  owner.abort()
  await writer.close()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(lock).not.toHaveBeenCalled()
})

test('a revision conflict or an unrecognized 409 never revokes the active session', async () => {
  const { signal } = new AbortController()
  const prepared = await prepareUnlock(account, value, signal)
  const lock = vi.fn()
  for (const scope of ['bookmarks', 'zen', { collection: 'notes' }] as const) {
    const storage = scopedOptions(prepared, scope, signal, lock)
    for (const status of [409, 412]) {
      vi.stubGlobal('fetch', async () => Response.json({ code: 'private' }, { status }))
      const response = await storage.request('/storage/notes', { method: 'POST' })
      expect(response.status).toBe(status)
    }
  }
  expect(lock).not.toHaveBeenCalled()
})

test('preparation rejects noncanonical keys, mismatches and cancelled imports before any request', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const owner = new AbortController()
  await expect(prepareUnlock(account, value.slice(0, -1) + 'B', owner.signal)).rejects.toThrow(
    /complete recovery key/,
  )
  await expect(prepareUnlock({ ...account, keyId: 'other' }, value, owner.signal)).rejects.toThrow(
    /doesn’t match/,
  )
  const pending = prepareUnlock(account, value, owner.signal)
  owner.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).not.toHaveBeenCalled()
})

test('each scope pins its account and sends only its own selector while preserving write conditions', async () => {
  const { signal } = new AbortController()
  const current = { ...account }
  const pending = prepareUnlock(current, value, signal)
  current.binding = 'changed'
  const prepared = await pending
  const { kid, proof } = await derive(value.match(/^(\d+)-(.+)$/))
  const fetch = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(null, { status: 412 }),
  )
  vi.stubGlobal('fetch', fetch)
  for (const [scope, base, library, collection] of [
    ['bookmarks', 'bookmarks', '1', null],
    ['zen', 'bookmarks', 'zen', null],
    [{ collection: 'spaces' }, 'inspector', null, 'spaces'],
    [{ collection: 'bookmarks' }, 'inspector', null, 'bookmarks'],
    [{ collection: 'zen' }, 'inspector', null, 'zen'],
  ] as const) {
    const options = scopedOptions(prepared, scope, signal)
    const response = await options.request('/storage/crypto', {
      method: 'POST',
      headers: {
        'X-Bookmark-Library': 'wrong',
        'X-Inspector-Collection': 'wrong',
        'If-Match': 'revision',
      },
    })
    expect(response.status).toBe(412)
    const [url, init] = fetch.mock.calls.at(-1)!
    expect(url).toBe(`/api/${base}/storage/crypto`)
    expect(init).toMatchObject({ mode: 'same-origin', cache: 'no-store', redirect: 'error' })
    expect(init.signal).toBe(signal)
    const headers = new Headers(init.headers)
    expect(headers.get('if-match')).toBe('revision')
    expect(headers.get('x-bookmark-library')).toBe(library)
    expect(headers.get('x-inspector-collection')).toBe(collection)
    expect(headers.get('x-account-binding')).toBe(account.binding)
    expect(headers.get('x-sync-key-id')).toBe(kid)
    expect(headers.get('x-sync-proof')).toBe(proof)
  }
  for (const collection of ['.', '..', '__proto__'])
    expect(() => scopedOptions(prepared, { collection }, signal)).toThrow(/Invalid collection/)
})
