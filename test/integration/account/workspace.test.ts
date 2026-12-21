import { afterEach, expect, test, vi } from 'vitest'
import { revokeAccount } from '../../../src/account/revoke.ts'
import { accountTransaction } from '../../../src/account/transaction.ts'
import type { Service } from '../../../src/app/service.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import * as transport from '../../../src/core/transport.ts'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'

const origin = 'https://sync.example.org'
const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const other = 'did:plc:xxxxxxxxxxxxxxxxxxxxxxxx'
const path = '/api/workspace/profile'
const avatar = `https://cdn.bsky.app/img/avatar/plain/${did}/bafkrei${'a'.repeat(52)}@jpeg`
const thumbnail = avatar.replace('/avatar/', '/avatar_thumbnail/')
const jpeg = new Uint8Array([255, 216, 255, 224, 0, 2, 255, 217])
const image = () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } })
const name = '@alice.example.org'
let db: Store

async function fixture(handle = name.slice(1)) {
  db = new Store(':memory:')
  const oauth = {
    identityResolver: { resolve: async (did: string) => ({ did, handle }) },
  } as unknown as Service['oauth']
  const app = testApp(db, origin, { oauth })
  const cookie = await browserCookie(db, did)
  const headers = pageHeaders(origin, did, cookie)
  const send = vi.spyOn(transport, 'secureFetch').mockRejectedValue(new Error('offline'))
  return { app, cookie, headers, send, profile: () => app.request(path, { headers }) }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await db.close()
})

test('a cold workspace resolves its verified custom handle and proxies only its own avatar', async () => {
  const { app, cookie, headers, send, profile } = await fixture()
  expect((await app.request(path, { headers: { cookie } })).status).toBe(403)
  expect((await app.request('/api/settings', { headers })).ok).toBe(true)
  expect(send).not.toHaveBeenCalled()
  send
    .mockResolvedValueOnce(Response.json({ did, avatar, handle: 'untrusted.example' }))
    .mockResolvedValueOnce(image())
  const result = await profile()
  const model = await result.json()
  expect(model).toEqual({
    name,
    avatar: expect.stringMatching(/^\/api\/workspace\/avatar\?v=[a-f0-9]{64}$/),
  })
  expect(result.headers.get('cache-control')).toBe('no-store')
  expect((await (await app.request('/api/settings', { headers })).json()).name).toBe(name)
  expect(await (await profile()).json()).toEqual(model)
  expect(send.mock.calls.map(([url]) => String(url))).toEqual([
    `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`,
    thumbnail,
  ])
  for (const [, init] of send.mock.calls) {
    expect(init?.credentials).toBe('omit')
    expect(Object.keys(init!.headers!)).toEqual(['accept'])
  }
  const response = await app.request(model.avatar, { headers: { cookie } })
  expect(response.headers.get('content-type')).toBe('image/jpeg')
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg)
  expect((await app.request(model.avatar)).status).toBe(403)
  const second = await browserCookie(db, other, 'second')
  send
    .mockResolvedValueOnce(Response.json({ did: other, avatar: avatar.replace(did, other) }))
    .mockResolvedValueOnce(image())
  const switched = await app.request(path, { headers: pageHeaders(origin, other, second) })
  expect((await switched.json()).avatar).toBeTruthy()
  expect((await app.request(model.avatar, { headers: { cookie: second } })).status).toBe(404)
  expect((await app.request(path, { headers: { ...headers, cookie: second } })).status).toBe(403)
})

test('a public profile cannot supply an unverified handle', async () => {
  const { send, profile } = await fixture('handle.invalid')
  send.mockResolvedValueOnce(Response.json({ did, handle: 'unverified.example' }))
  expect(await (await profile()).json()).toEqual({})
})

test('an offline public API does not hide the verified AT handle', async () => {
  const { profile } = await fixture()
  expect(await (await profile()).json()).toEqual({ name })
})

test.each([
  { did },
  { did: other, avatar },
  { did, avatar: avatar.replace(did, other) },
  { did, avatar: avatar.replace('cdn.bsky.app', 'cdn.bsky.app.evil.example') },
  { did, avatar: avatar + '?tracker=1' },
  { did, avatar: avatar.replace('bafkrei', '../') },
])('ignores missing or hostile public avatar %# and caches the miss', async (actor) => {
  const { send, profile } = await fixture()
  send.mockResolvedValueOnce(Response.json(actor))
  expect(await (await profile()).json()).toEqual({ name })
  expect(await (await profile()).json()).toEqual({ name })
  expect(send).toHaveBeenCalledTimes(1)
})

test.each([
  new Response(jpeg, { headers: { 'content-type': 'image/svg+xml' } }),
  new Response('<svg/>', { headers: { 'content-type': 'image/jpeg' } }),
  new Response(new Uint8Array(300_000), { headers: { 'content-type': 'image/jpeg' } }),
  Response.redirect('https://tracker.example'),
])('rejects unsafe image responses %#', async (response) => {
  const { send, profile } = await fixture()
  send.mockResolvedValueOnce(Response.json({ did, avatar })).mockResolvedValueOnce(response)
  expect(await (await profile()).json()).toEqual({ name })
  expect(send).toHaveBeenCalledTimes(2)
})

test('revocation during avatar download prevents both response and cache write', async () => {
  const { send, profile } = await fixture()
  send.mockResolvedValueOnce(Response.json({ did, avatar })).mockImplementationOnce(async () => {
    await browserCookie(db, other)
    return image()
  })
  expect((await profile()).status).toBe(403)
  expect(await db.get(keys.avatar(did))).toBeUndefined()
})

test.each(['success', 'failure'])(
  'a late %s preserves the first published avatar URL',
  async (outcome) => {
    const { app, cookie, send, profile } = await fixture()
    const version = 'b'.repeat(64)
    const url = `/api/workspace/avatar?v=${version}`
    send.mockResolvedValueOnce(Response.json({ did, avatar })).mockImplementationOnce(async () => {
      // Simulate another replica publishing while this request is in flight.
      await accountTransaction(db, did, () =>
        db.set(keys.avatar(did), { version, jpeg: Buffer.from(jpeg).toString('base64') }, 900),
      )
      if (outcome === 'failure') throw new Error('offline')
      return image()
    })
    expect(await (await profile()).json()).toEqual({ name, avatar: url })
    expect(await (await profile()).json()).toEqual({ name, avatar: url })
    expect((await app.request(url, { headers: { cookie } })).status).toBe(200)
  },
)

test('a late successful download replaces a concurrent negative cache entry', async () => {
  const { app, cookie, send, profile } = await fixture()
  send.mockResolvedValueOnce(Response.json({ did, avatar })).mockImplementationOnce(async () => {
    await accountTransaction(db, did, () => db.set(keys.avatar(did), null, 60))
    return image()
  })
  const model = await (await profile()).json()
  expect(model.avatar).toBeTruthy()
  expect(await (await profile()).json()).toEqual(model)
  expect((await app.request(model.avatar, { headers: { cookie } })).status).toBe(200)
})

test('expired images stop working and account deletion removes the refreshed image', async () => {
  const { app, cookie, send, profile } = await fixture()
  send.mockImplementation(async (url) =>
    String(url) === thumbnail ? image() : Response.json({ did, avatar }),
  )
  const first = await (await profile()).json()
  const start = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(start + 901_000)
  await db.prune()
  expect((await app.request(first.avatar, { headers: { cookie } })).status).toBe(404)
  const second = await (await profile()).json()
  expect(second.avatar).toBeTruthy()
  expect(second.avatar).not.toBe(first.avatar)
  await accountTransaction(db, did, () => revokeAccount(db, did, 'delete'))
  expect(await db.get(keys.avatar(did))).toBeUndefined()
})
