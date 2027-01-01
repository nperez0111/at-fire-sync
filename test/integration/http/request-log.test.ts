import { H3 } from 'h3'
import { expect, onTestFinished, test, vi } from 'vitest'
import * as logging from '../../../src/core/log.ts'
import { hash, random, sessionKeys } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { hawkAuthorization } from '../../support/hawk.ts'
import { desktopClient, iosClient } from '../../../src/firefox/identity.ts'
import { handler } from '../../../src/http/handler.ts'
import { testApp } from '../../support/app.ts'
import { testStore } from '../../support/store.ts'

test('only account 401s log a route group, without request data', async () => {
  const app = testApp(testStore(), 'https://sync.example.org')
  const logs = vi.spyOn(logging, 'log')
  onTestFinished(() => logs.mockRestore())

  for (const [path, status, group, body] of [
    ['/1.0/sync/1.5', 401, 'sync_token'],
    ['/v1/profile', 401, 'profile'],
    ['/v1/session/status', 401, 'session'],
    ['/1.5/123/storage/foo/private', 401],
    ['/v1/oauth/token', 400, undefined, '{'],
    ['/v1/jwks', 200],
  ] as const) {
    logs.mockClear()
    const response = await app.request(path + '?uid=private', {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer private', 'x-keyid': 'private' },
      body,
    })
    expect(response.status, path).toBe(status)
    expect(logs.mock.calls, path).toStrictEqual([
      [
        {
          event: 'request',
          area: path.startsWith('/1.5/') ? 'storage' : 'account',
          status,
          duration_ms: expect.any(Number),
          ...(group && { route_group: group }),
        },
      ],
    ])
  }
})

test('OAuth 401s log only bounded grant types and stages, even before desktop validation', async () => {
  const db = testStore()
  const app = testApp(db, 'https://sync.example.org')
  const logs = vi.spyOn(logging, 'log')
  onTestFinished(() => logs.mockRestore())
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const session = random()
  await db.set(keys.link(did), { did, secret: 'private' })
  await db.set(keys.session(hash(session)), { did, binding: hash('private'), scheme: 'bearer' })
  await db.set(keys.code(hash('private')), {
    id: hash(session),
    challenge: hash('different'),
    jwe: 'private',
  })
  const missing = 'Bearer fxs_' + random()
  const valid = 'Bearer fxs_' + session
  for (const [client_id, grant_type, authorization, stage, code = 'private'] of [
    [iosClient, 'refresh_token', 'Bearer private', 'grant_lookup'],
    [iosClient, 'authorization_code', 'Bearer private', 'code_lookup'],
    [desktopClient, 'fxa-credentials', missing, 'grant_lookup'],
    [desktopClient, 'authorization_code', missing, 'grant_lookup'],
    [desktopClient, 'authorization_code', valid, 'code_validation'],
    [desktopClient, 'authorization_code', valid, 'code_lookup', 'missing'],
    [desktopClient, 'private', 'Bearer private', 'credential'],
    ['private', 'refresh_token', missing, 'grant_lookup'],
    [desktopClient, 'fxa-credentials', valid, undefined],
  ] as const) {
    logs.mockClear()
    const response = await app.request('/v1/oauth/token?uid=private', {
      method: 'POST',
      headers: { authorization },
      body: JSON.stringify({
        client_id,
        grant_type,
        scope: 'profile',
        refresh_token: 'private',
        code,
        code_verifier: 'private',
      }),
    })
    expect(response.status).toBe(stage ? 401 : 200)
    if (stage) {
      expect(await response.text()).toBe('0')
      expect(JSON.stringify([...response.headers])).not.toContain(stage)
    }
    expect(logs.mock.calls).toStrictEqual([
      [
        {
          event: 'request',
          area: 'account',
          status: response.status,
          duration_ms: expect.any(Number),
          ...(stage && {
            route_group: 'oauth_token',
            grant_type:
              client_id === 'private' || grant_type === 'private' ? 'unknown' : grant_type,
            rejection_stage: stage,
          }),
        },
      ],
    ])
  }
})

test('device 401s log fixed operations and stages without disclosing request data or reasons', async () => {
  const db = testStore()
  const app = testApp(db, 'https://sync.example.org')
  const logs = vi.spyOn(logging, 'log')
  onTestFinished(() => logs.mockRestore())
  const raw = 'Bearer ' + random()
  for (const [path, method, operation, authorization, stage] of [
    ['attached_clients', 'GET', 'attached_clients', raw, 'credential'],
    ['device', 'POST', 'update', raw, 'grant_lookup'],
    ['device/destroy', 'POST', 'destroy', raw, 'grant_lookup'],
    ['device/commands', 'GET', 'poll', 'Bearer private', 'credential'],
    ['devices', 'GET', 'list', raw, 'grant_lookup'],
    ['devices/invoke_command', 'POST', 'invoke', 'Bearer fxs_' + random(), 'grant_lookup'],
    ['devices/notify', 'POST', 'notify', 'Hawk private', 'hawk_validation'],
  ] as const) {
    logs.mockClear()
    const response = await app.request('/v1/account/' + path + '?uid=private', {
      method,
      headers: { authorization },
      body: method === 'POST' ? '{"id":"private"}' : undefined,
    })
    expect(response.status, path).toBe(401)
    expect(await response.text()).toBe('0')
    expect(JSON.stringify([...response.headers])).not.toContain(stage)
    expect(logs.mock.calls).toStrictEqual([
      [
        {
          event: 'request',
          area: 'account',
          status: 401,
          duration_ms: expect.any(Number),
          route_group: 'device',
          device_operation: operation,
          rejection_stage: stage,
        },
      ],
    ])
  }
})

test('device logs distinguish replay, scheme and grant checks and omit labels on success', async () => {
  const db = testStore()
  const app = testApp(db, 'https://sync.example.org')
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const credentials = sessionKeys(random())
  const path = '/v1/account/devices'
  const hawk = hawkAuthorization(credentials, 'GET', path, { host: 'sync.example.org' })
  await db.set(keys.link(did), { did, secret: 'secret' })
  await db.set(keys.session(hash(credentials.id)), {
    did,
    binding: hash('secret'),
    key: credentials.key.toString('hex'),
  })
  const logs = vi.spyOn(logging, 'log')
  onTestFinished(() => logs.mockRestore())
  async function request(authorization: string, stage?: string) {
    logs.mockClear()
    const response = await app.request(path, { headers: { authorization } })
    expect(response.status).toBe(stage ? 401 : 200)
    expect(logs.mock.calls).toStrictEqual([
      [
        {
          event: 'request',
          area: 'account',
          status: response.status,
          duration_ms: expect.any(Number),
          ...(stage && { route_group: 'device', device_operation: 'list', rejection_stage: stage }),
        },
      ],
    ])
  }
  await request(hawk)
  await request(hawk, 'hawk_replay')
  const typed = 'Bearer fxs_' + credentials.id
  await request(typed, 'scheme')
  await db.del(keys.link(did))
  await request(typed, 'grant_validation')
})

test('unclassified account 401s never use path segments as labels', async () => {
  const logs = vi.spyOn(logging, 'log')
  onTestFinished(() => logs.mockRestore())
  const app = new H3()
  app.use((event) => {
    event.context.service = { db: testStore() }
  })
  app.get(
    '/v1/account/device/:id',
    handler(() => new Response(null, { status: 401 })),
  )
  await app.request('https://sync.example.org/v1/account/device/private')
  expect(logs.mock.calls).toStrictEqual([
    [
      {
        event: 'request',
        area: 'account',
        route_group: 'other',
        status: 401,
        duration_ms: expect.any(Number),
      },
    ],
  ])
})
