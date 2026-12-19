import { afterEach, expect, test, vi } from 'vitest'
import { handleWithoutRecoveryKey } from '../../../shared/auth'
import { useHandleSearch } from './search'

function setup() {
  vi.useFakeTimers()
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  return { fetch, ...useHandleSearch() }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('manual entry permits numeric handles while suggestions stop at a possible key prefix', async () => {
  const { search, fetch } = setup()
  const pattern = new RegExp(handleWithoutRecoveryKey.source, 'v')
  const handle = '1234567890123-alice.example'
  expect(pattern.test(handle)).toBe(true)
  search(handle)
  await vi.advanceTimersByTimeAsync(1000)
  expect(fetch).not.toHaveBeenCalled()

  const key = `1700000000000-${'a'.repeat(84)}_-`
  expect(pattern.test(key)).toBe(false)
  expect(pattern.test(`alice${key}.example`)).toBe(false)
})

test('pasting a recovery key or non-handle input cancels pending suggestions without sending it', async () => {
  const { search, fetch, message } = setup()
  const prefix = '1700000000000-'
  for (const value of [
    prefix,
    ` @${prefix}${'a'.repeat(86)} `,
    `alice${prefix}${'a'.repeat(86)}`,
    `alice${prefix}${'a'.repeat(86)}.example`,
    prefix + '_'.repeat(86),
    'alice@example.org',
    'did:plc:alice',
    'alice example',
    'https://alice.example',
    'a'.repeat(254),
  ]) {
    search('alice')
    search(value)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).not.toHaveBeenCalled()
    expect(message.value).toBe('')
  }
})

test('only the latest prefix is sent, without credentials or referrer, and transient errors retry once', async () => {
  const { search, fetch, actors, message, count } = setup()
  const retry = Promise.withResolvers<Response>()
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockReturnValueOnce(retry.promise)
  search(' @ali')
  search(' @alice ')
  await vi.advanceTimersByTimeAsync(500)
  expect(fetch).toHaveBeenCalledTimes(2)
  for (const [url, options] of fetch.mock.calls) {
    expect(String(url)).toBe(
      'https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead?q=alice&limit=4',
    )
    expect(options).toMatchObject({ referrerPolicy: 'no-referrer', credentials: 'omit' })
  }
  expect(message.value).toContain('Retrying')
  const avatar = 'https://cdn.bsky.app/img/avatar/plain/alice'
  retry.resolve(
    Response.json({
      actors: [
        { handle: 'alice.example', avatar },
        null,
        { handle: 'other.example', avatar: 'https://cdn.bsky.app.evil.example/tracker' },
      ],
    }),
  )
  await vi.advanceTimersByTimeAsync(0)
  expect(actors.value).toEqual([{ handle: 'alice.example', avatar }, { handle: 'other.example' }])
  expect(message.value).toBe('')
  expect(count.value).toContain('2 suggestions')
})

test('client errors and persistent outages leave a manual entry hint until the next edit', async () => {
  const { search, fetch, actors, message } = setup()
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
    .mockRejectedValue(new Error('offline'))
  search('alice.example')
  await vi.advanceTimersByTimeAsync(1000)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(message.value).toContain('Enter your full handle')
  search('bob')
  expect(message.value).toBe('')
  await vi.advanceTimersByTimeAsync(1000)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(actors.value).toEqual([])
  expect(message.value).toContain('Enter your full handle')
  search(' @ ')
  await vi.advanceTimersByTimeAsync(1000)
  expect(message.value).toBe('')
  expect(fetch).toHaveBeenCalledTimes(3)
})

test('another picker stays independent and late results cannot replace newer suggestions', async () => {
  const { search, fetch, actors, count } = setup()
  const other = useHandleSearch()
  const stale = Promise.withResolvers<Response>()
  fetch
    .mockReturnValueOnce(stale.promise)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ actors: [{ handle: 'bob.example' }] }))
  search('alice')
  other.search('carol')
  await vi.advanceTimersByTimeAsync(150)
  search('bob')
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(false)
  other.clear()
  await vi.advanceTimersByTimeAsync(500)
  stale.resolve(Response.json({ actors: [{ handle: 'alice.example' }] }))
  await vi.advanceTimersByTimeAsync(0)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(actors.value).toEqual([{ handle: 'bob.example' }])
  expect(count.value).toContain('1 suggestion')
  expect(other.message.value).toBe('')
})
