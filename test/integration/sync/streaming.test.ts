import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { ProtocolReply } from '../../../src/http/protocol.ts'
import { remote } from '../../../src/space/remote.ts'
import type { Item } from '../../../src/space/snapshot.ts'
import { listQuery, listRecords } from '../../../src/sync/query.ts'

async function request(
  query: string,
  scan: AsyncIterable<Item>,
  accept = 'application/json',
  res = new ProtocolReply(),
  method = 'GET',
) {
  const url = new URL('https://example.org/storage/history?' + query)
  await listRecords(
    { req: { method, headers: { accept } }, res, url },
    { items: {}, modified: 100 },
    listQuery(url.searchParams)!,
    scan,
  )
  return res.response()
}

test('HEAD needs neither payloads nor rows beyond the continuation check', async () => {
  async function* rows() {
    for await (const row of history(2)) {
      yield {
        ...row,
        get payload(): string {
          throw new Error('serialized HEAD')
        },
      }
    }
    assert.fail('read beyond the first page and its continuation')
  }
  const response = await request(
    'full&sort=index&limit=1',
    rows(),
    'application/newlines',
    undefined,
    'HEAD',
  )
  assert.equal(response.headers.get('content-type'), 'application/newlines')
  assert.equal(response.body, null)
})

async function* history(count: number, payload = '') {
  for (let i = count; i; i--) yield { id: String(i).padStart(12, '0'), modified: i, payload }
}

test('newline responses preserve Unicode and two-decimal timestamps', async () => {
  const response = await request('full=1', history(2, '🚲'), 'application/newlines')
  assert.equal(response.headers.get('content-type'), 'application/newlines')
  const text = await response.text()
  assert.match(text, /"modified":2\.00/)
  const [first, last, end] = text.split('\n')
  assert.equal(JSON.parse(first).payload, '🚲')
  assert.equal(JSON.parse(last).modified, 1)
  assert.equal(end, '')
})

test('desktop GUIDs are complete without an explicit limit', async () => {
  const response = await request('', history(3000))
  assert.equal(response.headers.get('x-weave-records'), '3000')
  assert.equal(response.headers.get('x-weave-next-offset'), null)
  assert.deepEqual(
    await response.json(),
    Array.from({ length: 3000 }, (_, i) => String(3000 - i).padStart(12, '0')),
  )
})

test.each([
  { total: 1, ids: [], next: null },
  { total: 4, ids: [2, 1], next: null },
  { total: 5, ids: [3, 2], next: '4' },
])(
  'pagination only advertises a nonempty next page ($total rows)',
  async ({ total, ids, next }) => {
    const page = await request('offset=2&limit=2', history(total))
    assert.equal(page.headers.get('x-weave-next-offset'), next)
    assert.equal(page.headers.get('x-weave-records'), String(ids.length))
    assert.deepEqual((await page.json()).map(Number), ids)
  },
)

test('external index order breaks ties by descending ID; missing ranks come last', async () => {
  async function* rows() {
    for (const id of ['z', 'B', 'a', '!', 'x'])
      yield {
        id,
        payload: 'x'.repeat(100000),
        modified: 2,
        sortindex: id === 'z' ? undefined : id === '!' ? -999999999 : 0,
      }
  }
  const page = await request('sort=index&full&offset=1&limit=3', rows())
  assert.equal(page.headers.get('x-weave-next-offset'), '4')
  assert.equal(page.headers.get('x-weave-records'), '3')
  assert.deepEqual(
    (await page.json()).map((item: Item) => item.id),
    ['a', 'B', '!'],
  )
  const tail = await request('sort=index&offset=4&limit=3', rows())
  assert.equal(tail.headers.get('x-weave-next-offset'), null)
  assert.deepEqual(await tail.json(), ['z'])
})

test.each(['scan failure', 'cancel', 'disconnect'])(
  '%s frees capacity for the next large response',
  async (failure) => {
    const payload = 'x'.repeat(100000)
    async function* broken() {
      yield* history(5, payload)
      throw new Error('incomplete scan')
    }
    // Each path alone must handle more than the eight concurrent large replies.
    for (let i = 0; i < 9; i++) {
      const controller = new AbortController()
      const res = new ProtocolReply(controller.signal)
      if (failure === 'scan failure') {
        await assert.rejects(request('full', broken(), undefined, res), /incomplete scan/)
        assert.equal(res.headersSent, false)
        continue
      }
      const response = await request('full', history(5, payload), undefined, res)
      if (failure === 'cancel') await response.body!.cancel()
      else {
        controller.abort()
        await assert.rejects(response.text(), { status: 503 })
      }
    }
  },
)

test('successful remote reads renew the budget, idle sessions expire, rate differs from quota', async () => {
  vi.useFakeTimers()
  try {
    let status = 200
    const did = 'did:example:alice'
    const fetchHandler = async () => Response.json({}, { status })
    const call = await remote(
      { restore: async () => ({ did, fetchHandler }) } as unknown as Parameters<typeof remote>[0],
      did,
    )
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(10000)
      await call('getRecord', {})
    }
    status = 429
    await assert.rejects(call('getRecord', {}), { reason: 'rate' })
    status = 507
    await assert.rejects(call('getRecord', {}), { reason: 'quota' })
    vi.advanceTimersByTime(45001)
    status = 200
    await assert.rejects(call('getRecord', {}), { status: 503 })
  } finally {
    vi.useRealTimers()
  }
})
