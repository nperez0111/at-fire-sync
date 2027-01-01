import { H3 } from 'h3'
import { expect, onTestFinished, test, vi } from 'vitest'
import * as logging from '../../../src/core/log.ts'
import { iosClient } from '../../../src/firefox/identity.ts'
import { handler } from '../../../src/http/handler.ts'
import { testApp } from '../../support/app.ts'
import { testStore } from '../../support/store.ts'

test('only account 401s log a route group, without request data', async () => {
  const app = testApp(testStore(), 'https://sync.example.org')
  const logs = vi.spyOn(logging, 'log')
  onTestFinished(() => logs.mockRestore())

  for (const [path, status, group, body] of [
    ['/1.0/sync/1.5', 401, 'sync_token'],
    [
      '/v1/oauth/token',
      401,
      'oauth_token',
      JSON.stringify({
        client_id: iosClient,
        grant_type: 'refresh_token',
        refresh_token: 'private',
      }),
    ],
    ['/v1/profile', 401, 'profile'],
    ['/v1/session/status', 401, 'session'],
    ['/v1/account/devices', 401, 'device'],
    ['/v1/account/device/commands', 401, 'device'],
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
