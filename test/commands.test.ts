import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { hash, random, sessionKeys } from '../src/core/crypto.ts'
import { hawkAuthorization } from './hawk.ts'
import { keys } from '../src/core/keys.ts'
import { androidClient, syncScope } from '../src/firefox/identity.ts'
import { Store } from '../src/core/store.ts'
import { removeCommands } from '../src/firefox/command-keys.ts'
import { createLink } from '../src/firefox/link.ts'
import { result, testApp } from './app.ts'

const origin = 'https://sync.example.org'
const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const command = 'https://identity.mozilla.com/cmd/open-uri'
const payload = { encrypted: 'opaque-ciphertext' }
const invoke = 'devices/invoke_command'
const poll = 'device/commands'
const notify = 'devices/notify'
const empty = { index: 0, messages: [], last: true }

function fixture() {
  const db = new Store(':memory:')
  const app = testApp(db, origin)
  async function client(mobile: boolean, owner = did) {
    const link =
      (await db.get(keys.link(owner))) ??
      (await createLink(db, owner, origin, '1700000000000-abcdefghijklmnopqrstuv', hash('proof')))
    const raw = random()
    const grantId = hash(raw)
    const grant = mobile ? keys.mobileRefresh(grantId) : keys.session(grantId)
    await db.set(grant, {
      did: owner,
      binding: hash(link.secret),
      ...(mobile && {
        clientId: androidClient,
        scope: `profile ${syncScope}`,
        sessionId: hash(random()),
      }),
    })
    const token = mobile ? raw : 'fxs_' + raw
    const request = (path: string, data?: object, bearer = token) =>
      app.request('/v1/account/' + path, {
        method: data ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + bearer },
        body: JSON.stringify(data),
      })
    const call = async (path: string, data?: object) => result(await request(path, data))
    const { id } = await call('device', {
      name: mobile ? 'Phone' : 'Computer',
      pushCallback: 'https://example.invalid/push',
      availableCommands: { [command]: 'wrapped-key' },
    })
    return { id, call, request, grant, grantId }
  }
  return { db, client }
}

test('a failed desktop mutation rolls back scheme selection but consumes the Hawk nonce', async () => {
  const db = new Store(':memory:')
  const app = testApp(db, origin)
  const path = '/v1/account/device'
  const credentials = sessionKeys(random())
  const root = keys.session(hash(credentials.id))
  const grant = { did, key: credentials.key.toString('hex'), binding: hash('secret') }
  await db.set(keys.link(did), { did, secret: 'secret' })
  await db.set(root, grant)
  const post = (authorization: string, body?: string) =>
    app.request(path, { method: 'POST', headers: { authorization }, body })
  const hawk = hawkAuthorization(credentials, 'POST', path, { host: new URL(origin).hostname })
  try {
    assert.equal((await post(hawk)).status, 400)
    assert.deepEqual(await db.get(root), grant)
    assert.equal((await post(hawk)).status, 401)
    const tx = vi.spyOn(db, 'transaction')
    assert.equal((await post('Bearer fxs_' + credentials.id, '{}')).status, 200)
    assert.equal(tx.mock.calls.length, 1)
    assert.equal((await db.get(root)).scheme, 'bearer')
  } finally {
    await db.close()
  }
})

test('Send Tab between desktop and mobile: opaque data, sender, replay and inclusive pagination', async () => {
  const { db, client } = fixture()
  const desktop = await client(false)
  const phone = await client(true)
  const target = phone.id
  await phone.call('device', { id: target, name: 'Renamed' })
  const devices = await desktop.call('devices')
  assert.ok(!JSON.stringify(devices).includes('example.invalid/push'))
  assert.equal(
    devices.find((d: { id: string }) => d.id === target).availableCommands[command],
    'wrapped-key',
  )
  for (const sender of ['spoofed', target]) {
    assert.deepEqual(await desktop.call(invoke, { target, command, payload, sender }), {
      enqueued: true,
      notified: false,
    })
  }
  assert.deepEqual(await desktop.call(poll), empty)
  const data = { command, payload, sender: desktop.id }
  const first = { index: 1, data }
  const second = { index: 2, data }
  assert.deepEqual(await phone.call(poll + '?index=0&limit=1'), {
    index: 1,
    messages: [first],
    last: false,
  })
  assert.deepEqual(await phone.call(poll + '?index=1'), {
    index: 2,
    messages: [first, second],
    last: true,
  })
  assert.deepEqual(await phone.call(poll + '?index=2'), {
    index: 2,
    messages: [second],
    last: true,
  })
  assert.deepEqual(await phone.call(poll + '?index=3'), empty)
  await phone.call(invoke, { target: desktop.id, command, payload })
  await removeCommands(db, did, phone.id)
  assert.deepEqual(await phone.call(poll), empty)
  assert.equal((await desktop.call(poll)).messages[0].data.sender, target)
  await db.close()
})

test('expired commands leave gaps, and invalid requests never queue messages', async () => {
  const { db, client } = fixture()
  const desktop = await client(false)
  const phone = await client(true)
  const message = { target: phone.id, command, payload }
  for (const patch of [
    { payload: [] },
    { payload: null },
    { ttl: -1 },
    { ttl: 1.5 },
    { ttl: 10000001 },
  ]) {
    assert.equal((await desktop.request(invoke, { ...message, ...patch })).status, 400)
  }
  for (const query of ['index=-1', 'index=1&index=2', 'limit=101', 'limit=foo', 'index=1.5']) {
    assert.equal((await phone.request(poll + '?' + query)).status, 400)
  }
  await desktop.call(invoke, { ...message, ttl: 0 })
  assert.deepEqual(await phone.call(poll), empty)
  await desktop.call(invoke, message)
  const page = await phone.call(poll)
  assert.equal(page.index, 2)
  assert.equal(page.messages.length, 1)
  await db.close()
})

test('commands require device credentials and a live same-account target advertising the command', async () => {
  const { db, client } = fixture()
  const desktop = await client(false)
  const phone = await client(true)
  const stranger = await client(false, 'did:plc:bcdefghijklmnopqrstuvwxy')
  const body = { target: phone.id, command, payload }
  const denied = async (response: Response, errno: number) => {
    assert.equal(response.status, 400)
    assert.equal((await response.json()).errno, errno)
  }
  await denied(await stranger.request(invoke, body), 123)
  await denied(await desktop.request(invoke, { ...body, command: 'toString' }), 157)
  await phone.call('device', { availableCommands: {} })
  await denied(await desktop.request(invoke, body), 157)
  assert.deepEqual(await phone.call(poll), empty)
  const access = random()
  await db.set(keys.mobileAccess(hash(access)), { id: phone.grantId, scope: ['profile'] })
  for (const path of [poll, invoke, notify]) {
    assert.equal((await phone.request(path, path === poll ? undefined : body, access)).status, 401)
  }
  await db.del(phone.grant)
  await denied(await desktop.request(invoke, body), 123)
  assert.equal((await phone.request(poll)).status, 401)
  await db.close()
})

test('Sync notification hints accept targeted or broadcast clients without creating commands', async () => {
  const { db, client } = fixture()
  const desktop = await client(false)
  const phone = await client(true)
  const payload = {
    version: 1,
    command: 'sync:collection_changed',
    data: { collections: ['clients'], reason: 'sendtab' },
  }
  assert.deepEqual(await desktop.call(notify, { to: [phone.id], payload, TTL: 3600 }), {})
  assert.deepEqual(await desktop.call(notify, { to: 'all', excluded: [desktop.id], payload }), {})
  assert.equal(
    (await desktop.request(notify, { to: 'all', payload: { command: 'bogus' } })).status,
    400,
  )
  assert.deepEqual(await phone.call(poll), empty)
  await db.close()
})
