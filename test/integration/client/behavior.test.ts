import assert from 'node:assert/strict'
import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import { test } from 'vitest'
import {
  createClient,
  createTokenStorage,
  deriveKeyId,
  type Client,
} from '../../../packages/client/index.ts'
import { Store } from '../../../src/core/store.ts'
import { testApp, testDevice } from '../../support/app.ts'
import { space } from '../../support/space.ts'

type Payload = { id: string; [field: string]: unknown }

// Seed wire values directly: older Firefox payloads aren't necessarily valid SDK create inputs.
function encrypted(key: Buffer, value: Payload) {
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]).toString(
    'base64',
  )
  const hmac = createHmac('sha256', key.subarray(32)).update(ciphertext).digest('hex')
  return {
    id: value.id,
    modified: 1,
    payload: JSON.stringify({ ciphertext, IV: iv.toString('base64'), hmac }),
  }
}

async function withFirefox(
  name: string,
  payload: Payload,
  run: (open: (loseWriteResponse?: boolean) => Promise<Client>) => Promise<void>,
) {
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const origin = 'https://storage.example.org'
  const root = randomBytes(64)
  const recoveryKey = '1700000000000-' + root.toString('base64url')
  const kid = await deriveKeyId(recoveryKey)
  const key = randomBytes(64)
  const keys = encrypted(root, {
    id: 'keys',
    default: [key.subarray(0, 32).toString('base64'), key.subarray(32).toString('base64')],
    collections: {},
  })
  const pds = space(did, kid)
  await pds.seed({
    modified: 1,
    collections: {
      ':crypto': { modified: 1, items: { ':keys': keys } },
      [':' + name]: { modified: 1, items: { [':' + payload.id]: encrypted(key, payload) } },
    },
  })
  const db = new Store(':memory:')
  try {
    const issue = await testDevice(db, origin, did, kid)
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    await run(async (loseWriteResponse = false) => {
      const storage = createTokenStorage(await issue(), async (url, init) => {
        const response = await app.request(String(url), init)
        if (loseWriteResponse && init?.method === 'POST' && response.ok)
          throw new Error('Connection closed after publication')
        return response
      })
      return createClient({ storage, recoveryKey })
    })
  } finally {
    await db.close()
  }
}

test('renaming a device preserves its original tab history, timestamps and grouping metadata', async () => {
  const urlHistory = ['https://example.org/current', 'https://example.org/previous']
  const device = {
    id: 'desktop_1234',
    clientName: 'Laptop',
    tabs: [
      {
        title: null,
        urlHistory,
        lastUsed: '1700000000.75',
        icon: null,
        pinned: false,
        index: 0,
        windowId: 'w1',
        tabGroupId: 'g1',
        extra: { color: 'blue' },
      },
      { title: 'News', urlHistory: ['https://news.example.org/'], lastUsed: 1700000001.5 },
    ],
    tabGroups: [{ id: 'g1', title: 'Reading' }],
  }
  await withFirefox('tabs', device, async (open) => {
    const client = await open()
    assert.deepEqual((await client.tabs.get(device.id))?.value, {
      kind: 'tabs',
      clientName: 'Laptop',
      tabs: [
        {
          title: '',
          urlHistory,
          lastUsed: 1700000000,
          icon: null,
          pinned: false,
          index: 0,
          windowId: 'w1',
          tabGroupId: 'g1',
        },
        { title: 'News', urlHistory: ['https://news.example.org/'], lastUsed: 1700000001 },
      ],
    })
    assert.equal((await client.tabs.update(device.id, { clientName: 'Work' })).status, 'committed')
    const fresh = await open()
    assert.deepEqual((await fresh.collection('tabs').get(device.id))?.value, {
      ...device,
      clientName: 'Work',
    })
    assert.equal((await fresh.tabs.update(device.id, { tabs: [] })).status, 'committed')
    assert.deepEqual((await (await open()).tabs.get(device.id))?.value, {
      kind: 'tabs',
      clientName: 'Work',
      tabs: [],
    })
  })
})

test('HTTP auth login edits preserve usage and password dates and cannot silently turn into form logins', async () => {
  const fields = {
    hostname: 'https://example.org:8443',
    username: '',
    password: 'synthetic',
    httpRealm: 'Members',
    formSubmitURL: null,
    usernameField: '',
    passwordField: '',
  }
  const login = {
    id: '{13a10008-2e88-42b1-b14c-7a9f2a0807f8}',
    ...fields,
    timeCreated: 1700000000000,
    timePasswordChanged: 1700000000123,
    timeLastUsed: 1700000000456,
    timesUsed: 12,
    timeLastBreachAlertDismissed: null,
  }
  await withFirefox('passwords', login, async (open) => {
    const client = await open()
    assert.deepEqual((await client.passwords.get(login.id))?.value, { kind: 'password', ...fields })
    await assert.rejects(client.passwords.update(login.id, { formSubmitURL: fields.hostname }))
    await assert.rejects(
      client.passwords.update(login.id, { hostname: 'https://example.org/login' }),
    )
    assert.equal((await client.passwords.update(login.id, { username: '新' })).status, 'committed')
    assert.deepEqual((await (await open()).collection('passwords').get(login.id))?.value, {
      ...login,
      username: '新',
    })
  })
})

test('a bad preference rejects the whole edit, including valid resets, without changing the collection', async () => {
  const prefs = {
    id: btoa('{ec8030f7-c20a-464f-9b0e-13a3a9e97384}'),
    value: { 'browser.startup.page': 3, 'browser.tabs.warnOnClose': false },
  }
  await withFirefox('prefs', prefs, async (open) => {
    const client = await open()
    for (const invalid of [1.5, 2147483648, -2147483649, NaN]) {
      await assert.rejects(
        client.preferences.update(prefs.id, {
          value: { 'browser.tabs.warnOnClose': null, 'browser.startup.page': invalid },
        }),
      )
    }
    const fresh = await open()
    assert.equal(fresh.collections.get('prefs'), client.collections.get('prefs'))
    assert.deepEqual((await fresh.collection('prefs').get(prefs.id))?.value, prefs)
    const reset = { value: { 'browser.tabs.warnOnClose': null } }
    assert.equal((await client.preferences.update(prefs.id, reset)).status, 'committed')
    assert.deepEqual((await (await open()).preferences.get(prefs.id))?.value, {
      kind: 'preferences',
      value: { ...prefs.value, ...reset.value },
    })
  })
})

test('a lost delete response is ambiguous; reopening reveals the tombstone and prevents a stale edit', async () => {
  const form = { id: 'form_entry01', name: 'city', value: 'Kyoto' }
  await withFirefox('forms', form, async (open) => {
    const stale = await open()
    const offline = await open(true)
    assert.equal((await offline.forms.delete(form.id)).status, 'unknown')
    assert.equal((await stale.forms.update(form.id, { value: 'Tokyo' })).status, 'conflict')
    const fresh = await open()
    const changes = await fresh.forms.page({ after: stale.collections.get('forms') })
    assert.deepEqual(
      changes.items.map(({ id, value }) => ({ id, value })),
      [{ id: form.id, value: { kind: 'deleted' } }],
    )
    assert.deepEqual((await fresh.collection('forms').get(form.id))?.value, {
      id: form.id,
      deleted: true,
    })
  })
})
