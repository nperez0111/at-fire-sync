import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Store } from '../../../src/core/store.ts'
import { testApp } from '../../support/app.ts'

const origin = 'https://storage.example.org'

test('Zen Sync from preferences opens connect without forwarding URL credentials', async () => {
  const db = new Store(':memory:')
  const app = testApp(db, origin)
  try {
    const start = await app.request(
      '/?context=oauth_webchannel_v1&entrypoint=preferences&action=email&service=sync&client_id=5882386c6d801776&response_type=code&state=unused&code_challenge=unused&keys_jwk=unused',
    )
    assert.equal(start.status, 303)
    assert.equal(start.headers.get('location'), '/connect')
    assert.equal((await app.request('/?service=sync')).headers.has('location'), false)
    assert.deepEqual(await (await app.request('/api/connect')).json(), {
      redirect: '/signin?returnTo=/connect',
    })
  } finally {
    await db.close()
  }
})

test('Zen Connect another device opens pairing without forwarding account hints', async () => {
  const db = new Store(':memory:')
  const app = testApp(db, origin)
  const start = await app.request(
    '/connect_another_device?context=oauth_webchannel_v1&entrypoint=preferences&service=sync&uid=unused&email=unused%40at.invalid',
  )
  assert.equal(start.status, 303)
  assert.equal(start.headers.get('location'), '/pair')
  assert.deepEqual(await (await app.request('/api/pair')).json(), {
    redirect: '/signin?returnTo=/pair',
  })
  await db.close()
})
