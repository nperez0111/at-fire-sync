import { expect, test } from 'vitest'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import type { Service } from '../../../src/app/service.ts'
import { scope } from '../../../src/space/personal.ts'
import { browserCookie, pageHeaders, result, testApp } from '../../support/app.ts'
import { marker } from '../../support/generation.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://sync.example.org'
const mobile = { platform: 'android', code_challenge: hash('verifier') }

test.each([did, 'did:plc:other'])(
  'only same-account reauthentication preserves an unfinished draft: %s',
  async (previous) => {
    const db = new Store(':memory:')
    const oauth = { callback: async () => ({ session: { did } }) } as unknown as Service['oauth']
    try {
      const app = testApp(db, origin, { oauth, getRemote: async () => async () => null })
      const cookie = await browserCookie(db, previous)
      const headers = { cookie }
      const page = await (await app.request('/api/connect', { headers })).json()
      expect(page.linked).toBe(false)
      expect(page).not.toHaveProperty('draftKey')
      const browser = hash('fixture')
      const draftRequest = (binding: string) =>
        app.request('/api/connect', {
          method: 'POST',
          headers: { cookie, origin, 'x-account-binding': binding },
        })
      expect((await draftRequest('wrong')).status).toBe(403)
      const { draftKey: draft } = await result(await draftRequest(page.binding))
      expect(draft).toBeTruthy()
      expect((await result(await draftRequest(page.binding))).draftKey).toBe(draft)
      expect(await (await app.request('/api/connect', { headers })).text()).not.toContain(draft)
      await db.set(keys.unlock(browser), 'short-lived')
      await db.set(keys.state('fixture'), { appState: 'flow' })
      await db.set(keys.loginFlow(hash('flow')), { started: Date.now(), target: '/settings' })
      const response = await app.request('/callback?state=fixture', {
        headers: { cookie: cookie + '; __Host-flow=flow' },
      })
      const sid = response.headers.get('set-cookie')!.match(/__Host-session=([^;]+)/)![1]
      expect(await db.get(keys.setupDraft(hash(sid)))).toBe(previous === did ? draft : undefined)
      expect(await db.get(keys.setupDraft(browser))).toBeUndefined()
      expect(await db.get(keys.unlock(hash(sid)))).toBeUndefined()
      expect(await db.get(keys.unlock(browser))).toBeUndefined()
    } finally {
      await db.close()
    }
  },
)

test('direct connect checks remote records without a fresh positive hint and reuses the result', async () => {
  const db = new Store(':memory:')
  const headers = { cookie: await browserCookie(db, did) }
  const calls: string[] = []
  const app = testApp(db, origin, {
    getRemote: async () => async (op, args) => {
      calls.push(op)
      if (op === 'getSpace')
        return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
      return { records: [{ rkey: 'generation' }] }
    },
  })
  try {
    for (const hint of [undefined, false, true]) {
      if (hint !== undefined) await db.set(keys.existing(did), hint, hint ? 0 : 600)
      calls.length = 0
      for (let i = 0; i < 2; i++) {
        const page = await (await app.request('/api/connect', { headers })).json()
        expect(page.linked).toBe(true)
        expect(page).not.toHaveProperty('draftKey')
        expect(
          (
            await app.request('/api/connect', {
              method: 'POST',
              headers: { ...headers, origin, 'x-account-binding': page.binding },
            })
          ).status,
        ).toBe(409)
      }
      expect(calls).toHaveLength(2)
      expect(calls).toContain('listRecords')
    }
  } finally {
    await db.close()
  }
})

test('connect fails closed on uncertain Space state and retries without caching the failure', async () => {
  const db = new Store(':memory:')
  const headers = { cookie: await browserCookie(db, did) }
  let state = 'offline'
  const app = testApp(db, origin, {
    getRemote: async () => async (op, args) => {
      if (state === 'offline') throw Error('offline')
      if (state === 'wrong policy') return { space: args.space }
      if (op === 'getSpace')
        return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
      return state === 'empty' ? { records: [] } : {}
    },
  })
  try {
    for (state of ['offline', 'wrong policy', 'malformed listing']) {
      const response = await app.request('/api/connect', { headers })
      const page = await response.json()
      expect(page.unavailable).toBe(true)
      expect(page).not.toHaveProperty('binding')
      expect(page).not.toHaveProperty('draftKey')
      expect(await db.get(keys.setupDraft(hash('fixture')))).toBeUndefined()
    }
    state = 'empty'
    expect((await (await app.request('/api/connect', { headers })).json()).linked).toBe(false)
  } finally {
    await db.close()
  }
})

test('a concurrent initialization mismatch switches setup to recovery on reload without issuing a link', async () => {
  const db = new Store(':memory:')
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  const kid = '1700000000000-abcdefghijklmnopqrstuv'
  let initialized = false
  const calls: string[] = []
  const app = testApp(db, origin, {
    getRemote: async () => async (op, args) => {
      calls.push(op)
      if (op === 'getSpace')
        return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
      if (op === 'getRecord' && initialized) return marker(did, kid)
      return { records: [] }
    },
  })
  try {
    expect((await (await app.request('/api/connect', { headers })).json()).linked).toBe(false)
    expect((await app.request('/api/connect', { method: 'POST', headers })).status).toBe(200)
    initialized = true
    const { transaction } = await result(
      await app.request('/begin', { method: 'POST', headers, body: '{}' }),
    )
    const finish = await app.request('/finish', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        transaction,
        kid,
        proof: hash('wrong'),
        challenge: hash('pkce'),
        jwe: '',
      }),
    })
    expect(finish.status).toBe(409)
    expect(await finish.json()).toMatchObject({ code: 'recovery_key_mismatch' })
    expect(await db.get(keys.link(did))).toBeUndefined()
    expect((await (await app.request('/api/connect', { headers })).json()).linked).toBe(true)
    expect((await app.request('/api/connect', { method: 'POST', headers })).status).toBe(409)
    expect(calls.length).toBeLessThanOrEqual(4)
    expect(calls.filter((op) => op === 'listRecords')).toHaveLength(1)
  } finally {
    await db.close()
  }
})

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
    await db.set('state:fixture', { appState: 'flow' })
    await db.set(keys.loginFlow(hash('flow')), {
      started: Date.now(),
      mobile: flow === 'mobile' ? mobile : undefined,
      target: flow === 'pair' ? '/pair' : undefined,
    })
    const app = testApp(db, origin, { oauth })
    const response = await app.request('/callback?state=fixture', {
      headers: { cookie: '__Host-flow=flow', accept: 'text/html' },
    })
    const sid = response.headers.get('set-cookie')?.match(/__Host-session=([^;]+)/)?.[1]
    const native = sid && (await db.get('mobile-browser:' + hash(sid)))
    const location = response.headers.get('location')
    let error
    if (location?.startsWith('/signin?picker=')) {
      expect(response.status).toBe(303)
      expect(sid).toBeUndefined()
      const cookie = response.headers.get('set-cookie')!.split(';')[0]
      const retry = await app.request('/api' + location, { headers: { cookie } })
      error = (await retry.json()).error
    }
    return { response, calls, native, error, existing: await db.get('existing:' + did) }
  } finally {
    await db.close()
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
    const { error, calls } = await callback(
      () => Response.json({}),
      `${scope}&authority=${owner}`,
      'mobile',
    )
    expect(error).toBe('denied')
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
  const { error, calls } = await callback(
    () => Response.json({}),
    scope.replace('&manage=create', ''),
  )
  expect(error).toBe('denied')
  expect(calls).toEqual([])
})

test('PDS failures stop sign-in before issuing a browser session', async () => {
  for (const result of [
    new Response('unsupported', { status: 404 }),
    Response.json({ error: 'InvalidRequest' }, { status: 400 }),
    Response.json({ policy: { $type: 'other' } }),
    new Response(null, { status: 403 }),
  ]) {
    const { error } = await callback(() => result)
    expect(error).toBe(result.status === 403 ? 'denied' : 'unavailable')
  }
})
