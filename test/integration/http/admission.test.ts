import { expect, test, vi } from 'vitest'
import type { H3Event } from 'h3'
import type { Service } from '../../../src/app/service.ts'
import * as logging from '../../../src/core/log.ts'
import { Store } from '../../../src/core/store.ts'
import { gate, source } from '../../../src/http/admission.ts'
import { readBody } from '../../../src/http/protocol.ts'
import { browserCookie, testApp, testDevice } from '../../support/app.ts'
import { hawkAuthorization } from '../../support/hawk.ts'
import { space } from '../../support/space.ts'

const origin = 'https://sync.example.org'

test('only an explicitly trusted single real IP overrides the connection address', () => {
  const headers = new Headers({ 'x-real-ip': '192.0.2.1', 'x-forwarded-for': '192.0.2.2' })
  const event = { req: { headers, ip: '127.0.0.1' } } as H3Event
  expect(source(event, false)).toBe('127.0.0.1')
  expect(source(event, true)).toBe('192.0.2.1')
  headers.set('x-real-ip', '2001:db8::1')
  expect(source(event, true)).toBe('2001:db8::1')
  for (const invalid of ['192.0.2.1, 192.0.2.2', 'unknown', '::1%spoof']) {
    headers.set('x-real-ip', invalid)
    expect(source(event, true)).toBe('127.0.0.1')
  }
})

test('a busy source cannot consume other slots and a new window does not drop active work', () => {
  const enter = gate({ seconds: 1, requests: 3, perSource: 2, active: 2, parallel: 1 })
  const first = enter('a', 0)
  expect(() => enter('a', 1)).toThrow('429')
  const second = enter('b', 1)
  expect(() => enter('c', 1)).toThrow('503')
  first()
  enter('a', 2)()
  expect(() => enter('a', 3)).toThrow('429')
  expect(() => enter('c', 3)).toThrow('503')
  expect(() => enter('b', 1000)).toThrow('429')
  second()
  enter('b', 1001)()
  enter('a', 1001)()
})

test('slow OAuth starts reject excess work before body parsing and leave other routes available', async () => {
  const db = new Store(':memory:')
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const oauth = {
    async authorize() {
      calls++
      await wait
      return new URL('https://auth.example.org/authorize')
    },
  } as unknown as Service['oauth']
  const app = testApp(db, origin, { oauth })
  const login = (body = 'handle=a.example') =>
    app.request('/login', { method: 'POST', headers: { origin }, body })
  const pending = [login(), login(), login()]
  try {
    await expect.poll(() => calls, { timeout: 1000 }).toBe(3)
    const excess = await login('a'.repeat(65537))
    expect(excess.status).toBe(429)
    expect(excess.headers.get('retry-after')).toBe('60')
    expect(excess.headers.get('cache-control')).toBe('no-store')
    expect((await app.request('/health')).status).toBe(200)
    expect((await app.request('/api/signin')).status).toBe(200)
    expect((await app.request('/1.5/1/info/collections')).status).toBe(401)
    release()
    for (const response of await Promise.all(pending)) {
      expect(response.status).toBe(303)
      expect(response.headers.get('location')).toBe('https://auth.example.org/authorize')
    }
    expect(calls).toBe(3)
    expect((await login('a'.repeat(65537))).status).toBe(413)
  } finally {
    release()
    await Promise.allSettled(pending)
    await db.close()
  }
})

test('background checks retain slots without delaying pages or renewing rejected sessions', async () => {
  const db = new Store(':memory:')
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const oauth = { restore: () => wait } as unknown as Service['oauth']
  try {
    await db.set('at:' + did, {})
    const app = testApp(db, origin, { oauth })
    const headers = { cookie: await browserCookie(db, did) }
    for (let i = 0; i < 12; i++) expect((await app.request('/', { headers })).ok).toBe(true)
    const rejected = await app.request('/api/settings', { headers })
    expect(rejected.status).toBe(429)
    expect(rejected.headers.has('set-cookie')).toBe(false)
    expect((await app.request('/health', { headers })).status).toBe(200)
    release()
    let accepted: Response = rejected
    await expect
      .poll(
        async () => {
          accepted = await app.request('/api/settings', { headers })
          return accepted.status
        },
        { timeout: 1000 },
      )
      .not.toBe(429)
    expect(accepted.status).toBe(200)
    expect(accepted.headers.get('set-cookie')).toContain('__Host-session=')
  } finally {
    release()
    await db.close()
  }
})

test('fragmented bodies preserve UTF-8 bytes and enforce limits across chunks', async () => {
  const request = (size: number) =>
    ({
      body: (async function* () {
        yield Buffer.alloc(size, 97)
        for (const byte of Buffer.from('☃')) yield Uint8Array.of(byte)
      })(),
    }) as unknown as Request
  expect(await readBody(request(65533))).toBe('a'.repeat(65533) + '☃')
  await expect(readBody(request(65534))).rejects.toMatchObject({ status: 413 })
  await expect(readBody(request(2699998), true)).rejects.toMatchObject({ status: 413 })
})

test('signed Sync requests back off for excess collections but still admit metadata', async () => {
  const db = new Store(':memory:')
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const kid = '1700000000000-abcdefghijklmnopqrstuv'
  const app = testApp(db, origin, {
    async getRemote(_, did) {
      const pds = space(did, kid)
      await pds.seed({
        modified: 1,
        collections: {
          ':tabs': { modified: 1, items: { ':tab': { id: 'tab', modified: 1, payload: did } } },
        },
      })
      return async (op, args, missing) => {
        if (String(args.rkey).startsWith('chunk-')) {
          calls++
          await wait
        }
        return pds.call(op, args, missing)
      }
    },
  })
  async function read(suffix: string, resource = 'storage/tabs') {
    const did = 'did:plc:abcdefghijklmnopqrstuvw' + suffix
    const issue = await testDevice(db, origin, did, kid)
    const auth = await issue()
    const path = `/1.5/${auth.uid}/${resource}`
    const authorization = hawkAuthorization(auth, 'GET', path, { host: 'sync.example.org' })
    return app.request(path, { headers: { authorization } })
  }
  const logs = vi.spyOn(logging, 'log')
  const pending = ['a', 'b', 'c'].map((suffix) => read(suffix))
  try {
    await expect.poll(() => calls, { timeout: 1000 }).toBe(3)
    const busy = await read('d')
    expect(busy.status).toBe(503)
    expect(busy.headers.get('retry-after')).toBe('10')
    expect(busy.headers.get('x-weave-backoff')).toBe('10')
    expect(await busy.text()).toBe('0')
    expect(logs).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'space',
        status: 503,
        failure_stage: 'snapshot',
        collection_busy: true,
      }),
    )
    logs.mockClear()
    expect(calls).toBe(3)
    expect((await read('m', 'info/collections')).status).toBe(200)
    expect(calls).toBe(3)
    release()
    for (const response of await Promise.all(pending)) expect(response.status).toBe(200)
    expect((await read('e')).status).toBe(200)
    expect(calls).toBe(4)
    const events = logs.mock.calls
      .map(([entry]) => entry)
      .filter((entry) => entry.event === 'space')
    expect(events).toHaveLength(5)
    for (const entry of events) expect(entry).not.toHaveProperty('collection_busy')
  } finally {
    logs.mockRestore()
    release()
    await Promise.allSettled(pending)
    await db.close()
  }
})
