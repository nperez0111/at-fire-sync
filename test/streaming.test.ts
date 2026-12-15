import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { ProtocolReply } from '../src/http/protocol.ts'
import { remote } from '../src/space/remote.ts'
import type { Item } from '../src/space/snapshot.ts'
import { listQuery, listRecords } from '../src/sync/query.ts'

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

test('HEAD counts without serializing or sorting even for a large index listing', async () => {
  let seen = 0
  async function* rows() {
    for await (const row of history(30000)) {
      seen++
      yield {
        ...row,
        get payload(): string {
          throw new Error('serialized HEAD')
        },
      }
    }
  }
  const response = await request(
    'full&sort=index&offset=2&limit=3',
    rows(),
    'application/newlines',
    undefined,
    'HEAD',
  )
  assert.equal(seen, 6)
  assert.equal(response.headers.get('x-weave-records'), '3')
  assert.equal(response.headers.get('x-weave-next-offset'), '5')
  assert.equal(response.headers.get('content-type'), 'application/newlines')
  assert.equal(response.body, null)
})

async function* history(count: number, payload = '') {
  for (let i = count; i; i--) yield { id: String(i).padStart(12, '0'), modified: i, payload }
}

test(
  'unpaginated mobile history streams beyond 32 MiB without dropping the tail',
  { timeout: 30000 },
  async () => {
    const payload = '🚲'.repeat(32768)
    const response = await request('full=1', history(257, payload), 'application/newlines')
    assert.equal(response.headers.get('x-weave-records'), '257')
    assert.equal(response.headers.get('x-weave-next-offset'), null)
    assert.equal(response.headers.get('content-type'), 'application/newlines')
    let next = 257
    for await (const chunk of response.body!) {
      const text = Buffer.from(chunk).toString()
      assert.ok(text.endsWith('\n'))
      assert.match(text, /"modified":\d+\.00/)
      for (const line of text.trimEnd().split('\n')) {
        const item = JSON.parse(line)
        assert.equal(item.modified, next--)
        assert.equal(item.payload, payload)
      }
    }
    assert.equal(next, 0)
  },
)

test('desktop GUIDs are complete, and explicit pages stop after exactly one lookahead', async () => {
  const response = await request('', history(30000))
  assert.equal(response.headers.get('x-weave-records'), '30000')
  assert.equal(response.headers.get('x-weave-next-offset'), null)
  const ids = await response.json()
  assert.equal(ids.length, 30000)
  for (let i = 0; i < ids.length; i++) assert.equal(ids[i], String(30000 - i).padStart(12, '0'))
  for (const total of [1, 4, 10]) {
    let read = 0
    async function* rows() {
      for await (const row of history(total)) {
        read++
        yield row
      }
    }
    const page = await request('offset=2&limit=2', rows())
    assert.equal(read, Math.min(5, total))
    assert.equal(page.headers.get('x-weave-records'), total === 1 ? '0' : '2')
    assert.equal(page.headers.get('x-weave-next-offset'), total === 10 ? '4' : null)
    assert.deepEqual((await page.json()).map(Number), total === 1 ? [] : [total - 2, total - 3])
  }
})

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

test('scan failure, response cancellation and disconnect release even undrained spools', async () => {
  const payload = 'x'.repeat(100000)
  async function* broken() {
    yield* history(5, payload)
    throw new Error('incomplete scan')
  }
  for (let i = 0; i < 10; i++) {
    const failed = new ProtocolReply()
    await assert.rejects(request('full', broken(), undefined, failed), /incomplete scan/)
    assert.equal(failed.headersSent, false)
    const controller = new AbortController()
    const res = new ProtocolReply(controller.signal)
    const response = await request('full', history(5, payload), undefined, res)
    if (i % 2) await response.body!.cancel()
    else {
      controller.abort()
      await assert.rejects(response.text(), { status: 503 })
    }
  }
})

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
