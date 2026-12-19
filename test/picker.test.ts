import { afterEach, expect, test, vi } from 'vitest'
// @ts-expect-error Browser module is plain JS.
import { connectSearch, searchHandles } from '../src/client/search.js'

let disconnect: () => void

afterEach(() => {
  disconnect()
  vi.unstubAllGlobals()
})

function setup(value: string) {
  const input = Object.assign(new EventTarget(), { value })
  const report = vi.fn()
  disconnect = connectSearch(input, report)
  const url = new URL(
    'https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead?limit=4',
  )
  url.searchParams.set('q', value)
  const controller = new AbortController()
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  return {
    input,
    report,
    url,
    controller,
    fetch,
    search: () => searchHandles(url, controller.signal),
  }
}

test('search retries once with a normalized handle and clears feedback on success', async () => {
  const { search, fetch, report, url } = setup(' @alice ')
  const result = Response.json({ actors: [{ handle: 'alice.example' }] })
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(result)
  expect(await search()).toBe(result)
  expect(url.searchParams.get('q')).toBe('alice')
  expect(url.searchParams.get('limit')).toBe('4')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls[0][1].referrerPolicy).toBe('no-referrer')
  expect(report.mock.calls).toEqual([['Retrying handle search…'], ['']])
})

test('a rejected query keeps manual entry available until the next edit', async () => {
  const { search, fetch, input, report } = setup('alice.example')
  fetch.mockResolvedValue(new Response(null, { status: 400 }))
  expect(await (await search()).json()).toEqual({ actors: [] })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('Enter your full handle'))
  expect(input.value).toBe('alice.example')
  input.dispatchEvent(new Event('input'))
  expect(report).toHaveBeenLastCalledWith('')
})

test('superseded searches cannot retry or announce an outage', async () => {
  const { search, fetch, controller, report } = setup('alice')
  fetch.mockRejectedValue(new Error('offline'))
  const pending = search()
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(report.mock.calls).toEqual([['']])
})
