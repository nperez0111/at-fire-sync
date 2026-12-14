import { expect, test } from 'vitest'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import type { Service } from '../src/app/service.ts'
import { scope } from '../src/space/personal.ts'
import { testApp } from './app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://sync.example.org'
const mobile = { platform: 'android', code_challenge: hash('verifier') }

async function callback(respond: (space: string) => Response, grant = scope, flow = 'signin') {
  const db = new Store(':memory:')
  const calls: string[] = []
  const session = {
    did,
    getTokenInfo: async () => ({ scope: grant }),
    fetchHandler(path: string, init: RequestInit) {
      const url = new URL(path, origin)
      calls.push(url.pathname)
      if (url.pathname.endsWith('.listRecords')) {
        expect(init.method ?? 'GET').toBe('GET')
        expect(url.searchParams.get('excludeValues')).toBe('true')
        return Response.json({ records: [{ rkey: 'generation' }] })
      }
      return respond(url.searchParams.get('space')!)
    },
  }
  const oauth = {
    callback: async () => ({ session }),
    restore: async () => session,
  } as unknown as Service['oauth']
  try {
    db.set('state:fixture', { appState: 'flow' })
    if (flow === 'mobile') db.set('mobile-flow:' + hash('flow'), mobile)
    if (flow === 'pair') db.set('return:' + hash('flow'), '/pair')
    const app = testApp(db, origin, { oauth })
    const response = await app.request('/callback?state=fixture', {
      headers: { cookie: '__Host-flow=flow', accept: 'text/html' },
    })
    const sid = response.headers.get('set-cookie')?.match(/__Host-session=([^;]+)/)?.[1]
    const native = sid && db.get('mobile-browser:' + hash(sid))
    return { response, calls, native, existing: db.get('existing:' + did) }
  } finally {
    db.db.close()
  }
}

test('a fresh instance with existing records prompts for recovery instead of a new key', async () => {
  const { existing, response } = await callback((space) =>
    Response.json({ space, policy: { $type: 'com.atproto.personalspace.policy' } }),
  )
  expect(response.headers.get('location')).toBe('/connect')
  expect(response.headers.get('set-cookie')).toMatch(/__Host-session=.*Max-Age=31536000/i)
  expect(existing).toBe(true)
})

test.each([scope, scope.replace('?', `?authority=${did}&`)])(
  'mobile accepts personal Space grant %s without creating storage',
  async (grant) => {
    const { response, calls, native } = await callback(
      () => Response.json({ error: 'SpaceNotFound' }, { status: 400 }),
      grant,
      'mobile',
    )
    expect(response.headers.get('location')).toBe('/connect')
    expect(native).toEqual(mobile)
    expect(calls).toEqual(['/xrpc/com.atproto.space.getSpace'])
  },
)

test.each(['did:plc:other', `${did}&authority=${did}`])(
  'rejects wrong or ambiguous Space authority %s',
  async (owner) => {
    const { response, calls } = await callback(
      () => Response.json({}),
      `${scope}&authority=${owner}`,
      'mobile',
    )
    expect(response.status).toBe(403)
    expect(calls).toEqual([])
  },
)

test('an existing personal Space allows pairing', async () => {
  const { response, calls } = await callback(
    (space) => Response.json({ space, policy: { $type: 'com.atproto.personalspace.policy' } }),
    scope,
    'pair',
  )
  expect(response.headers.get('location')).toBe('/pair')
  expect(calls).toEqual(['/xrpc/com.atproto.space.getSpace'])
})

test('partial grants fail before probing storage', async () => {
  const { response, calls } = await callback(
    () => Response.json({}),
    scope.replace('&manage=create', ''),
  )
  expect(response.status).toBe(403)
  expect(response.headers.has('set-cookie')).toBe(false)
  expect(calls).toEqual([])
})

test('PDS failures stop sign-in before issuing a browser session', async () => {
  for (const result of [
    new Response('unsupported', { status: 404 }),
    Response.json({ error: 'InvalidRequest' }, { status: 400 }),
    Response.json({ policy: { $type: 'other' } }),
    new Response(null, { status: 403 }),
  ]) {
    const { response } = await callback(() => result)
    expect(response.status).toBe(result.status === 403 ? 403 : 503)
    expect(response.headers.has('location')).toBe(false)
    expect(response.headers.has('set-cookie')).toBe(false)
    expect(await response.text()).toContain(
      result.status === 403 ? 'allow AT Fire Sync' : 'supports Spaces',
    )
  }
})
