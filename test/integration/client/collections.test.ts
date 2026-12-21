import assert from 'node:assert/strict'
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import { test, vi } from 'vitest'
import { CollectionConflictError } from '../../../src/client/collections/errors.ts'
import { openInspector, validateInspectorDraft } from '../../../src/client/inspector.ts'
import { prepareUnlock } from '../../../src/client/library-unlock.ts'
import { openHistory } from '../../../src/client/history-source.ts'
import { openPasswords } from '../../../src/client/passwords.ts'
import { openDevices } from '../../../src/client/devices.ts'
import { marker } from '../../support/generation.ts'
import {
  createClient,
  createSyncStorage,
  createTokenStorage,
  importRecoveryKey,
  SyncConflictError,
  type SyncStorageOptions,
} from '../../../packages/client/index.ts'
import { handoff } from '../../../src/client/bookmark-links.ts'
import { addBookmark } from '../../../src/client/bookmark-add.ts'
import { bookmarkSource, openBookmarkSnapshot } from '../../../src/client/bookmark-source.ts'
import { previewLibrary } from '../../../src/client/library/preview.ts'
import { zenSource, zenChanges } from '../../../src/client/zen-source.ts'
import { hash } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { browserCookie, pageHeaders, testApp, testDevice } from '../../support/app.ts'
import { space } from '../../support/space.ts'
import {
  sealed,
  type Client,
  type WriteResult,
  type ConditionalBatch,
  type Storage,
  type StoredRecord,
} from '../../../packages/client/types.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const root = randomBytes(64)
const recoveryKey = '1700000000000-' + root.toString('base64url')
const keyId =
  '1700000000000-' +
  createHash('sha256').update(root).digest().subarray(0, 16).toString('base64url')
const fallback = randomBytes(64)
const bookmarks = randomBytes(64)

function pair(key: Buffer) {
  return [key.subarray(0, 32).toString('base64'), key.subarray(32).toString('base64')]
}

// Generate Firefox Sync records independently of the SDK's Web Crypto implementation.
function record(
  key: Buffer,
  value: { id: string; [field: string]: unknown },
  modified = 1,
): StoredRecord {
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]).toString(
    'base64',
  )
  const hmac = createHmac('sha256', key.subarray(32)).update(ciphertext).digest('hex')
  return {
    id: value.id,
    modified,
    payload: JSON.stringify({ ciphertext, IV: iv.toString('base64'), hmac }),
  }
}

const keys = record(root, {
  id: 'keys',
  default: pair(fallback),
  collections: { bookmarks: pair(bookmarks) },
})
const url = 'https://example.org/'

test('inspector review matches actual encrypted size at the final AES block', async () => {
  const crypto = await (await importRecoveryKey(recoveryKey)).openKeys(keys)
  const note = { id: 'a', title: '星' }
  note.title += 'x'.repeat(196511 - Buffer.byteLength(JSON.stringify(note)))
  const review = () => validateInspectorDraft('notes', 'a', JSON.stringify(note, null, 2))
  assert.deepEqual(review(), note)
  await crypto.encrypt('notes', note)
  note.title += 'x'
  assert.throws(review, /256 KiB/)
  await assert.rejects(crypto.encrypt('notes', note))
  note.title = 'x'.repeat(200 * 1024)
  assert.throws(review, /256 KiB/)
})

test('inspector review validates raw tab timestamps and history fields before encryption', () => {
  for (const lastUsed of [' ', '1', 1.5, -1, null]) {
    const tabs = [{ title: 'Example', urlHistory: [url], lastUsed }]
    assert.throws(() =>
      validateInspectorDraft('tabs', 'a', JSON.stringify({ id: 'a', clientName: 'Phone', tabs })),
    )
  }
  const entry = { id: 'a', histUri: url, visits: [{ date: 1, type: 1 }] }
  for (const change of [
    { title: null },
    { visits: [{ date: '1', type: 1 }] },
    { visits: [{ date: 1, type: 10 }] },
  ])
    assert.throws(() =>
      validateInspectorDraft('history', 'a', JSON.stringify({ ...entry, ...change })),
    )
})

test('inspector validates drafts without disclosing invalid plaintext or dropping custom fields', () => {
  const note = { id: 'a', title: 'private', other: { nested: [1, null, false] } }
  assert.deepEqual(validateInspectorDraft('notes', 'a', JSON.stringify(note)), note)
  for (const [collection, text] of [
    ['notes', '{"id":"a","title":"private","title":2}'],
    ['notes', '{"id":"a","private":9007199254740993}'],
    ['notes', '{"id":"a","private":'],
    ['notes', '{"id":"a","deleted":true}'],
    ['notes', '{"id":"private"}'],
    ['history', '{"id":"a","histUri":"javascript:private","visits":[{"date":1,"type":1}]}'],
    ['tabs', '{"id":"a","clientName":"private","tabs":[{"urlHistory":[]}]}'],
    ['clients', '{"id":"a","commands":[]}'],
  ]) {
    assert.throws(
      () => validateInspectorDraft(collection, 'a', text),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.doesNotMatch(error.message, /private/)
        return true
      },
    )
  }
})

test('inspector locks on unauthorized reads and writes, ignoring replies after lock', async () => {
  const account = { did, keyId, binding: 'fixture' }
  const note = { id: 'note', title: 'private' }
  try {
    for (const status of [401, 403, 409]) {
      for (const method of ['GET', 'POST']) {
        const owner = new AbortController()
        let denied = false
        vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
          if (denied && init.method === method)
            return status === 409
              ? Response.json({ code: 'recovery_key_mismatch' }, { status })
              : new Response(null, { status })
          if (path.endsWith('/info/collections'))
            return Response.json({ notes: 1 }, { headers: { 'X-AT-Sync-Revision': 'fixture' } })
          return Response.json([path.includes('/storage/crypto?') ? keys : record(fallback, note)])
        })
        const lock = vi.fn(() => owner.abort())
        const prepared = await prepareUnlock(account, recoveryKey, owner.signal)
        const session = await openInspector(prepared, 'notes', owner.signal, lock)
        assert.deepEqual((await session.page()).records[0].value, note)
        denied = true
        await assert.rejects(
          method === 'GET' ? session.page() : session.save(note.id, { ...note, title: 'edit' }),
          { name: 'AbortError' },
        )
        assert.equal(lock.mock.calls.length, 1)
      }
    }
    const old = new AbortController()
    const lock = vi.fn()
    vi.stubGlobal('fetch', async () => {
      old.abort()
      return new Response(null, { status: 403 })
    })
    const prepared = await prepareUnlock(account, recoveryKey, old.signal)
    await assert.rejects(openInspector(prepared, 'notes', old.signal, lock), {
      name: 'AbortError',
    })
    assert.equal(lock.mock.calls.length, 0)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('inspector pages and edits encrypted records, preserving expiry and reopening after save', () =>
  exerciseCollections('inspector'))
test('devices join tabs by ID, preserve them on rename and delete them with the client', () =>
  exerciseCollections('devices'))

async function exerciseCollections(view: 'inspector' | 'devices') {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const pds = space(did, keyId)
    const proof = createHash('sha256')
      .update('AT Firefox binding v1:' + recoveryKey.slice(14))
      .digest('base64url')
    const app = testApp(db, origin, {
      getRemote: async () => async (op, args, missing) =>
        op === 'getRecord' && args.rkey === 'generation'
          ? marker(did, keyId, proof)
          : pds.call(op, args, missing),
    })
    const cookie = await browserCookie(db, did)
    const binding = pageHeaders(origin, did, cookie)['x-account-binding']
    const expires = Math.floor(Date.now() / 1000) + 3600
    const history = {
      id: 'a',
      histUri: url,
      visits: [{ date: 1700000000000000, type: 1 }],
      extra: true,
    }
    const tabs = { id: 'phone', clientName: 'Phone', tabs: [{ title: 'Tab', urlHistory: [url] }] }
    const rows = Array.from({ length: 100 }, (_, i) =>
      record(fallback, { ...history, id: `b${i}` }),
    )
    const login = {
      id: 'login',
      hostname: 'https://example.org',
      username: 'test',
      password: 'fixture',
      timePasswordChanged: 10,
      extra: true,
    }
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':meta': {
          modified: 1,
          items: {
            ':global': { id: 'global', modified: 1, payload: '{"storageVersion":5}' },
            ':bad': { id: 'bad', modified: 1, payload: '{"private":1,"private":2}' },
          },
        },
        ':clients': {
          modified: 1,
          items: {
            ...(view === 'devices'
              ? { ':invalid': record(fallback, { id: 'invalid', name: '\u200b ' }) }
              : {}),
            ':phone': record(fallback, {
              id: 'phone',
              name: 'Fennec on Tablet',
              type: 'mobile',
              commands: [{ command: 'fixture' }],
            }),
          },
        },
        ':history': {
          modified: 1,
          items: {
            ...Object.fromEntries(rows.map((row) => [':' + row.id, row])),
            ':a': { ...record(fallback, history), expires, sortindex: 7 },
          },
        },
        ':tabs': {
          modified: 1,
          items: {
            ':phone': record(fallback, tabs),
            ...(view === 'devices' ? { ':other': record(fallback, { ...tabs, id: 'other' }) } : {}),
          },
        },
        ':passwords': { modified: 1, items: { ':login': record(fallback, login) } },
        ':bookmarks': { modified: 1, items: { ':example_link': record(bookmarks, link) } },
        ':spaces': {
          modified: 1,
          items: { ':work': record(fallback, { id: 'work', kind: 'space' }) },
        },
        ':notes': {
          modified: 1,
          items: {
            ':bad': record(bookmarks, { id: 'bad' }),
            ':dead': record(fallback, { id: 'dead', deleted: true }),
            ':lossy': record(fallback, { id: 'lossy', count: 2 ** 60 }),
            ':note': record(fallback, { id: 'note', title: 'old' }),
          },
        },
      },
    })
    let offline = false
    let posts = 0
    const historyReads: URLSearchParams[] = []
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (init.method === 'GET' && path.includes('/storage/history?'))
        historyReads.push(new URL(path, origin).searchParams)
      if (init.method === 'POST') posts++
      if (offline) throw new Error('private')
      return app.request(path, { ...init, headers: { ...init.headers, origin, cookie } })
    })
    const controller = new AbortController()
    const prepared = await prepareUnlock({ did, binding, keyId }, recoveryKey, controller.signal)
    const open = (name: string) => openInspector(prepared, name, controller.signal)
    if (view === 'devices') {
      const browseDevices = () => openDevices(prepared, controller.signal, () => assert.fail())
      const currentDevices = await browseDevices()
      const staleDevices = await browseDevices()
      assert.equal(currentDevices.skipped, 1)
      assert.equal(currentDevices.devices.length, 1)
      assert.equal(currentDevices.devices[0].browser, 'Fennec')
      assert.equal(currentDevices.devices[0].session?.tabs[0].title, 'Tab')
      assert.ok(!('commands' in currentDevices.devices[0]))
      await assert.rejects(currentDevices.rename('phone', '  '))
      await assert.rejects(currentDevices.rename('missing', 'Other'))
      await currentDevices.rename('phone', 'Reading tablet')
      await assert.rejects(staleDevices.rename('phone', 'Stale'), /stale/)
      const refreshedClients = await open('clients')
      assert.deepEqual(
        (await refreshedClients.page()).records.find((row) => row.id === 'phone')?.value,
        {
          id: 'phone',
          type: 'mobile',
          commands: [{ command: 'fixture' }],
          name: 'Reading tablet',
        },
      )
      const updatedDevices = await browseDevices()
      assert.equal(updatedDevices.devices.length, 1)
      assert.equal(updatedDevices.devices[0].session?.tabs.length, 1)
      await assert.rejects(updatedDevices.remove('missing'))
      await assert.rejects(staleDevices.remove('phone'), /stale/)
      await updatedDevices.remove('phone')
      const clients = await (await open('clients')).page()
      assert.deepEqual(clients.records.find((row) => row.id === 'phone')?.value, {
        id: 'phone',
        deleted: true,
      })
      const remaining = await browseDevices()
      assert.equal(remaining.devices.length, 0)
      assert.equal(remaining.skipped, 1)
      const sessions = (await (await open('tabs')).page()).records
      assert.deepEqual(sessions.find((row) => row.id === 'phone')?.value, {
        id: 'phone',
        deleted: true,
      })
      assert.deepEqual(sessions.find((row) => row.id === 'other')?.value, { ...tabs, id: 'other' })
      await assert.rejects(remaining.remove('phone'))
      controller.abort()
      await assert.rejects(staleDevices.rename('phone', 'Cancelled'), { name: 'AbortError' })
      return
    }
    const bookmarkSession = await open('bookmarks')
    const bookmark = (await bookmarkSession.page()).records[0]
    assert.equal(bookmark.id, 'example_link')
    assert.ok(bookmark.value)
    await assert.rejects(bookmarkSession.save(bookmark.id, bookmark.value), /read-only/)

    const zen = await open('spaces')
    const staleZen = await open('spaces')
    const work = (await zen.page()).records[0]
    assert.deepEqual(work.value, { id: 'work', kind: 'space' })
    await staleZen.page()
    const raw = { id: 'work', kind: 'space', data: { children: ['absent'], extra: true } }
    await assert.rejects(zen.save('work', { ...raw, id: 'other' }))
    await assert.rejects(zen.save('work', { ...raw, deleted: true }))
    assert.equal(posts, 0)
    await zen.save('work', raw)
    await assert.rejects(staleZen.save('work', work.value), CollectionConflictError)
    const reopened = await open('spaces')
    assert.deepEqual((await reopened.page()).records[0].value, raw)
    const crypto = await open('crypto')
    assert.equal((await crypto.page()).records[0].value, null)
    const meta = await open('meta')
    const metadata = await meta.page()
    assert.deepEqual(metadata.records[0].value, { storageVersion: 5 })
    assert.ok(metadata.records[1].error)
    const clients = await open('clients')
    const phone = {
      id: 'phone',
      name: 'Fennec on Tablet',
      type: 'mobile',
      commands: [{ command: 'fixture' }],
    }
    assert.deepEqual((await clients.page()).records[0].value, phone)
    await assert.rejects(clients.save('phone', { id: 'phone', commands: [] }))
    const inspector = await open('history')
    let cached: unknown
    const trusted = {
      ...prepared,
      cache: {
        async read() {
          return cached
        },
        async write(name: string, data: unknown) {
          assert.equal(name, 'history')
          cached = data
        },
      },
    }
    const timeline = async () => (await openHistory(trusted, controller.signal)).first.records
    const cold = await openHistory(trusted, controller.signal)
    assert.equal(cold.first.records.length, 100)
    assert.ok(cold.first.next)
    assert.equal(cached, undefined)
    offline = true
    await assert.rejects(cold.page(cold.first.next))
    assert.equal(cached, undefined)
    offline = false
    assert.equal((await cold.page(cold.first.next)).records.length, 1)
    assert.ok(cached)
    assert.doesNotMatch(JSON.stringify(cached), /histUri/)
    historyReads.length = 0
    assert.equal((await timeline()).length, 101)
    assert.equal(historyReads.length, 0)
    const first = await inspector.page()
    assert.equal(first.records.length, 25)
    assert.ok(first.next)
    let last = first
    while (last.next) last = await inspector.page(last.next)
    assert.deepEqual(last.records, [{ id: 'a', modified: 1, value: history }])
    await assert.rejects(inspector.save('a', { ...history, id: 'b' }))
    await assert.rejects(inspector.save('a', { ...history, deleted: true }))
    await assert.rejects(inspector.save('a', { ...history, histUri: 'javascript:alert(1)' }))
    const edit = { ...history, title: 'private title' }
    await inspector.save('a', edit)
    historyReads.length = 0
    const refreshed = await timeline()
    assert.equal(refreshed.length, 101)
    assert.deepEqual(refreshed.find((row) => row.id === 'a')?.value, edit)
    assert.equal(historyReads[0]?.get('newer'), '1')
    assert.equal(historyReads[1]?.get('limit'), '1')
    assert.equal(historyReads.length, 2)
    historyReads.length = 0
    assert.deepEqual((await timeline()).find((row) => row.id === 'a')?.value, edit)
    assert.equal(historyReads.length, 0)
    cached = { ...Object(cached), records: [] }
    const repaired = await openHistory(trusted, controller.signal)
    assert.ok(repaired.first.next)
    await repaired.page(repaired.first.next)
    assert.equal(historyReads.length, 2)
    assert.ok(historyReads.every((query) => !query.has('newer')))
    historyReads.length = 0
    assert.equal((await timeline()).length, 101)
    assert.equal(historyReads.length, 0)
    const stored = (await pds.verify()).state.collections[':history'].items[':a']
    assert.equal(stored.expires, expires)
    assert.equal(stored.sortindex, 7)
    assert.doesNotMatch(stored.payload, /private title/)
    offline = true
    await assert.rejects(inspector.page(), /Record saved/)
    offline = false
    assert.deepEqual((await inspector.page()).records[0].value, edit)
    const devices = await open('tabs')
    await devices.page()
    await assert.rejects(devices.save('phone', { ...tabs, tabs: [{ urlHistory: [] }] }))
    await devices.save('phone', { ...tabs, clientName: 'Updated' })
    assert.deepEqual((await devices.page()).records[0].value, { ...tabs, clientName: 'Updated' })
    const notes = await open('notes')
    const page = await notes.page()
    assert.ok(page.records.find((row) => row.id === 'bad')?.error)
    assert.ok(page.records.find((row) => row.id === 'lossy')?.error)
    for (const id of ['bad', 'dead', 'missing', 'lossy'])
      await assert.rejects(notes.save(id, { id }))
    await assert.rejects(notes.save('note', { id: 'note', count: Infinity }))
    const stale = await open('notes')
    await stale.page()
    await notes.save('note', { id: 'note', title: 'new' })
    await assert.rejects(stale.save('note', { id: 'note', title: 'old' }), CollectionConflictError)
    await assert.rejects(stale.page(), CollectionConflictError)
    assert.deepEqual((await notes.page()).records[0].value, { id: 'note', title: 'new' })
    const passwords = () => openPasswords(prepared, controller.signal, () => assert.fail())
    const firstLogin = await passwords()
    const staleLogin = await passwords()
    assert.equal(firstLogin.logins[0].username, 'test')
    await firstLogin.save('login', 'updated', 'fixture')
    await assert.rejects(staleLogin.save('login', 'stale', 'fixture'), /stale/)
    const updated = await passwords()
    assert.equal(updated.logins[0].changed, 10)
    await updated.save('login', 'updated', 'replacement')
    const inspect = await open('passwords')
    const saved = (await inspect.page()).records[0].value
    assert.ok(saved && typeof saved === 'object' && 'extra' in saved && saved.extra === true)
    assert.ok('password' in saved && saved.password === '••••••••')
    await assert.rejects(inspect.save('login', login))
    const latest = (await passwords()).logins[0]
    assert.equal(latest.password, 'replacement')
    assert.ok(latest.changed > 10)
    offline = true
    await assert.rejects(notes.save('note', { id: 'note' }), /Save unconfirmed/)
    offline = false
    const beforeLock = posts
    const pending = notes.save('note', { id: 'note', title: 'cancelled' })
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    assert.equal(posts, beforeLock)
    await assert.rejects(notes.page(), { name: 'AbortError' })
  } finally {
    vi.unstubAllGlobals()
    await db.close()
  }
}

test('inspector requires scoped, authenticated, single-record updates and rejects stale revisions', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const pds = space(did, keyId)
    const row = record(fallback, { id: 'a', title: 'before' })
    await pds.seed({
      modified: 1,
      collections: { ':notes': { modified: 1, items: { ':a': row } } },
    })
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    const headers = {
      ...pageHeaders(origin, did, await browserCookie(db, did)),
      'x-sync-key-id': keyId,
      'x-sync-proof': hash('proof'),
      'x-inspector-collection': 'notes',
      'content-type': 'application/json',
    }
    const info = async (extra = {}) =>
      app.request('/api/inspector/info/collections', { headers: { ...headers, ...extra } })
    for (const field of [
      'cookie',
      'x-account-binding',
      'x-sync-proof',
      'x-sync-key-id',
      'x-inspector-collection',
    ])
      assert.equal((await info({ [field]: '' })).ok, false)
    const revision = async () => '?revision=' + (await info()).headers.get('x-at-sync-revision')
    const token = await revision()
    const edit = { id: 'a', payload: record(fallback, { id: 'a', title: 'after' }).payload }
    const passwordPost = (body: unknown, extra = {}) =>
      app.request('/api/passwords/storage/passwords' + token, {
        method: 'POST',
        headers: { ...headers, 'x-inspector-collection': 'passwords', ...extra },
        body: JSON.stringify(body),
      })
    assert.equal((await passwordPost([edit], { 'x-inspector-collection': 'notes' })).status, 403)
    assert.equal((await passwordPost([edit], { origin: 'https://elsewhere.example' })).status, 403)
    const post = async (body: unknown, query = token, name = 'notes', extra = {}) =>
      app.request('/api/inspector/storage/' + name + query, {
        method: 'POST',
        headers: { ...headers, 'x-inspector-collection': name, ...extra },
        body: JSON.stringify(body),
      })
    for (const name of [
      'bookmarks',
      'Spaces',
      'clients',
      'crypto',
      'meta',
      'keyring',
      'passwords',
      'creditcards',
      'prefs',
      'addons',
      'addresses',
      'extension-storage',
    ])
      assert.equal((await post([edit], token, name)).status, 403)
    assert.equal(
      (await post([edit], token, 'notes', { origin: 'https://elsewhere.example' })).status,
      403,
    )
    assert.equal(
      (await post([edit], token, 'notes', { 'x-inspector-collection': 'history' })).status,
      403,
    )
    for (const body of [
      [{ ...edit, ttl: null }],
      [{ ...edit, sortindex: 1 }],
      [{ ...edit, payload: 'cleartext' }],
      [edit, { ...edit, id: 'b' }],
      [edit, {}],
    ]) {
      assert.equal((await post(body)).status, 400)
      assert.equal((await passwordPost(body)).status, 400)
    }
    assert.equal((await post([edit], '')).status, 400)
    assert.equal((await post([{ ...edit, id: 'missing' }])).status, 412)
    assert.equal(pds.stats.writes, 0)
    for (const name of ['crypto', 'meta', 'notes']) {
      const pinned = await revision()
      const store = await pds.load({ collection: name, ids: ['a'] })
      const modified = store.state.modified + 1
      await store.commit(modified, new Map([['a', { ...row, modified }]]))
      assert.equal((await post([edit], pinned)).status, 412)
      assert.equal(
        (await app.request('/api/inspector/storage/notes' + pinned + '&limit=25', { headers }))
          .status,
        412,
      )
    }
    assert.equal((await pds.verify()).state.collections[':notes'].items[':a'].payload, row.payload)
  } finally {
    await db.close()
  }
})
const folder = {
  id: 'toolbar',
  type: 'folder',
  title: 'Toolbar',
  children: ['example_link'],
  extra: 42,
}
const link = {
  id: 'example_link',
  type: 'bookmark',
  parentid: folder.id,
  title: '星',
  bmkUri: url,
  tags: ['keep'],
}

async function library(db: Store, origin: string, pds: ReturnType<typeof space>) {
  const app = testApp(db, origin, { getRemote: async () => pds.call })
  const cookie = await browserCookie(db, did)
  const headers = {
    ...pageHeaders(origin, did, cookie),
    'x-sync-key-id': keyId,
    'x-sync-proof': hash('proof'),
  }
  return (scope: '1' | 'zen'): SyncStorageOptions => ({
    did,
    keyId,
    request: (path, init) =>
      app.request('/api/bookmarks' + path, {
        ...init,
        headers: { ...init.headers, ...headers, 'x-bookmark-library': scope },
      }),
  })
}

test('bookmark handoffs preserve a single URL and reject executable or credential-bearing links', () => {
  const target = 'https://example.net/星?q=a+b&url=two#section'
  for (const [service, prefix] of [
    ['Kipclip', 'https://kipclip.com/save?url='],
    ['Semble', 'https://semble.so/url?id='],
    ['Bluesky', 'https://bsky.app/intent/compose?text='],
  ] as const) {
    assert.equal(handoff(service, target), prefix + encodeURIComponent(target))
    assert.throws(() => handoff(service, 'javascript:alert(1)'))
    assert.throws(() => handoff(service, 'https://user:secret@example.com'))
  }
})

test('new library readers observe the cache before live metadata and replace incomplete baselines', async () => {
  const db = new Store(':memory:')
  try {
    const pds = space(did, keyId)
    const work = { id: 'work', kind: 'space', data: { name: 'Private space', children: [] } }
    const spaceRow = record(fallback, work)
    const bookmarkRow = record(bookmarks, link)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':spaces': {
          modified: 1,
          items: { ':work': spaceRow, ':old': record(fallback, { id: 'old', deleted: true }) },
        },
        ':bookmarks': { modified: 1, items: { ':example_link': bookmarkRow } },
      },
    })
    const options = await library(db, 'https://storage.example.org', pds)
    const recovery = await importRecoveryKey(recoveryKey)
    const stored = new Map<string, string>()
    const requests: string[] = []
    const cache = {
      async read(name: string) {
        requests.push(`read:${name}`)
        const saved = stored.get(name)
        return saved && JSON.parse(saved)
      },
      async write(name: string, value: unknown) {
        requests.push(`write:${name}`)
        stored.set(name, JSON.stringify(value))
      },
    }
    const signal = new AbortController().signal
    function source(scope: '1' | 'zen') {
      const transport = options(scope)
      return {
        ...transport,
        request(path: string, init: RequestInit) {
          const parsed = new URL(path, url)
          requests.push(
            parsed.pathname +
              (parsed.searchParams.has('newer') ? ':' + parsed.searchParams.get('newer') : ''),
          )
          return transport.request(path, init)
        },
      }
    }
    const zen = () => zenSource(source('zen'), recovery, signal, cache)()
    const links = () =>
      bookmarkSource(
        () => openBookmarkSnapshot(source('1'), recovery, signal),
        signal,
        () => {},
        cache,
      )()
    const auth = ['/info/collections', '/storage/crypto']
    await links()
    await zen()
    assert.doesNotMatch([...stored.values()].join(''), /Private space|星|example\.org|deleted/)
    assert.deepEqual(JSON.parse(stored.get('bookmarks')!).records, [bookmarkRow])
    assert.deepEqual(JSON.parse(stored.get('spaces')!).records[0], spaceRow)
    for (const snapshot of stored.values()) {
      assert.deepEqual(JSON.parse(snapshot).keys, keys)
      assert.ok(!snapshot.includes(recoveryKey))
      assert.ok(!snapshot.includes(pair(fallback)[0]))
    }
    requests.length = 0
    assert.equal([...(await links()).rows][0].value.kind, 'bookmark')
    assert.equal((await zen()).spaces[0].label, 'Private space')
    assert.deepEqual(requests.splice(0), ['read:bookmarks', ...auth, 'read:spaces', ...auth])
    // The preview has no transport or write capability. The panel reimports
    // the same recovery key and passes the original cache only on live open.
    const preview = { root: await importRecoveryKey(recoveryKey), cache: { read: cache.read } }
    const cachedBookmarks = await previewLibrary(preview, signal, false)
    assert.ok(cachedBookmarks && !cachedBookmarks.zenOnly && cachedBookmarks.hasZen)
    assert.equal('api' in cachedBookmarks, false)
    assert.equal(cachedBookmarks.rows[0].value.kind, 'bookmark')
    assert.deepEqual(requests.splice(0), ['read:bookmarks'])
    Object.assign(cachedBookmarks.rows[0].value, { title: 'Preview-only mutation' })
    const liveBookmark = [...(await links()).rows][0].value
    assert.ok(liveBookmark.kind === 'bookmark' && liveBookmark.title === link.title)
    assert.deepEqual(requests.splice(0), auth)
    const local = await previewLibrary(preview, signal, true)
    assert.ok(local?.zenOnly)
    assert.equal('save' in local.zen, false)
    assert.equal(local.zen.spaces[0].label, 'Private space')
    assert.deepEqual(requests.splice(0), ['read:spaces'])
    Object.assign(local.zen.records.get('old')!, { deleted: false })
    const edit = await pds.load({ collection: 'spaces', ids: ['work'] })
    await edit.commit(
      2,
      new Map([['work', record(fallback, { ...work, data: { name: 'New' } }, 2)]]),
    )
    const refreshed = await zen()
    assert.equal(refreshed.spaces[0].label, 'New')
    assert.deepEqual(refreshed.records.get('old'), { id: 'old', deleted: true })
    assert.deepEqual(requests.splice(0), [
      ...auth,
      '/storage/spaces:1',
      '/storage/spaces',
      'write:spaces',
    ])
    assert.deepEqual((await zen()).records.get('old'), { id: 'old', deleted: true })
    assert.deepEqual(requests.splice(0), ['read:spaces', ...auth])
    const saved = JSON.parse(stored.get('spaces')!)
    const [first, second] = saved.records
    for (const corrupt of [
      { version: 1 },
      { version: 2 },
      { keys: undefined },
      { keys: { ...keys, payload: '{}' } },
      { collection: 'bookmarks' },
      { crypto: 0 },
      { meta: 3 },
      { records: [first] },
      { records: [first, first] },
      { records: [first, { ...second, payload: '{}' }] },
    ]) {
      stored.set('spaces', JSON.stringify({ ...saved, ...corrupt }))
      assert.equal((await zen()).records.size, 2)
      assert.deepEqual(requests.splice(0), [
        'read:spaces',
        ...auth,
        '/storage/spaces',
        'write:spaces',
      ])
    }
    const broken = await pds.load({ collection: 'spaces', ids: ['work'] })
    await broken.commit(3, new Map([['work', record(bookmarks, work, 3)]]))
    const partial = await zen()
    assert.equal(partial.unreadable, 1)
    assert.equal(partial.records.has('work'), false)
    await assert.rejects(partial.save([]), /Incomplete Zen data/)
    assert.deepEqual(requests, ['read:spaces', ...auth, '/storage/spaces:2', '/storage/spaces'])
  } finally {
    await db.close()
  }
})

test('local library preview rejects partial, unreadable, wrong-key and cancelled snapshots', async () => {
  const recovery = await importRecoveryKey(recoveryKey)
  const item = record(bookmarks, link)
  const snapshot = {
    version: 3,
    collection: 'bookmarks',
    modified: 1,
    crypto: 1,
    meta: null,
    keys,
    hasZen: false,
    count: 1,
    records: [item],
  }
  const controller = new AbortController()
  const { signal } = controller
  for (const corrupt of [
    { version: 2 },
    { keys: undefined },
    { keys: { ...keys, payload: '{}' } },
    { count: 2 },
    { records: [record(fallback, link)] },
    { records: [item, item], count: 2 },
    { records: [{ ...item, modified: 2 }] },
    { collection: 'spaces' },
  ]) {
    const cache = { read: async () => ({ ...snapshot, ...corrupt }) }
    assert.equal(await previewLibrary({ root: recovery, cache }, signal, false), undefined)
  }
  const other = await importRecoveryKey('1700000000000-' + randomBytes(64).toString('base64url'))
  assert.equal(
    await previewLibrary({ root: other, cache: { read: async () => snapshot } }, signal, false),
    undefined,
  )
  const pending = Promise.withResolvers<unknown>()
  const late = previewLibrary(
    { root: recovery, cache: { read: () => pending.promise } },
    signal,
    false,
  )
  controller.abort()
  pending.resolve(snapshot)
  await assert.rejects(late, { name: 'AbortError' })
})

for (const collection of ['bookmarks', 'spaces'] as const) {
  const zen = collection === 'spaces'
  const item = zen
    ? record(fallback, { id: 'work', kind: 'space', data: { name: 'Work' } })
    : record(bookmarks, link)
  const saved = {
    version: 3,
    collection,
    modified: 1,
    crypto: 1,
    meta: null,
    keys,
    hasZen: zen,
    count: 1,
    records: [item],
  }
  function transport(
    modified: number | undefined,
    count: number,
    rows: StoredRecord[],
  ): SyncStorageOptions {
    return {
      did,
      keyId,
      async request(path) {
        if (path === '/info/collections')
          return Response.json(
            { crypto: 1, [collection]: modified },
            {
              headers: {
                'X-AT-Sync-Revision': 'current',
                [zen ? 'X-Zen-Count' : 'X-Bookmark-Count']: String(count),
              },
            },
          )
        if (path.startsWith('/storage/crypto?')) return Response.json([keys])
        assert.ok(path.startsWith(`/storage/${collection}?`))
        return Response.json(rows)
      },
    }
  }
  test(`${collection} a live revision cannot publish across a later deletion marker`, async () => {
    const root = await importRecoveryKey(recoveryKey)
    for (const mode of ['cold', 'shared reader', 'preview timeout', 'failed read'] as const) {
      const signal = new AbortController().signal
      let head = 0
      let observed: number | undefined
      let disk: unknown
      const release = Promise.withResolvers<void>()
      const adopted = Promise.withResolvers<void>()
      const cache = {
        async read() {
          if (mode === 'failed read' && !head) throw Error('Unavailable')
          if (mode === 'preview timeout') await release.promise
          observed = head
          adopted.resolve()
          return disk
        },
        async write(_: string, value: unknown) {
          if (observed === head || mode === 'failed read') disk = value
        },
      }
      if (mode === 'preview timeout') {
        const timer = new AbortController()
        const preview = previewLibrary({ root, cache, previewSignal: timer.signal }, signal, zen)
        timer.abort()
        assert.equal(await preview, undefined)
      }
      const old = transport(1, 1, [item])
      const options: SyncStorageOptions = {
        ...old,
        async request(path, init) {
          const response = await old.request(path, init)
          if (path === '/info/collections') {
            // Another tab invalidates after the server pins this revision.
            head++
            if (mode === 'shared reader')
              await previewLibrary({ root, cache }, new AbortController().signal, zen)
            if (mode === 'preview timeout') {
              release.resolve()
              await adopted.promise
            }
          }
          return response
        },
      }
      const open = (source: SyncStorageOptions, owner: AbortSignal) =>
        zen
          ? zenSource(source, root, owner, cache)()
          : bookmarkSource(
              () => openBookmarkSnapshot(source, root, owner),
              owner,
              () => {},
              cache,
            )()
      assert.equal((await open(options, signal)).unreadable, 0)
      assert.equal(disk, undefined, mode)
      // A fresh mount can adopt the marker before opening a new revision.
      await open(transport(2, 1, [{ ...item, modified: 2 }]), new AbortController().signal)
      assert.ok(await previewLibrary({ root, cache }, new AbortController().signal, zen), mode)
    }
  })

  test(`${collection} cannot reopen a missing, empty, unreadable or incomplete live collection from cache`, async () => {
    const root = await importRecoveryKey(recoveryKey)
    for (const result of ['missing', 'empty', 'unreadable', 'partial'] as const) {
      let disk: unknown = saved
      const cache = {
        read: async () => disk,
        write: async (_: string, value: unknown) => {
          disk = value
        },
        invalidate: async (name: string) => {
          assert.equal(name, collection)
          disk = undefined
        },
      }
      const signal = new AbortController().signal
      assert.ok(await previewLibrary({ root, cache }, signal, zen))
      const rows = result === 'unreadable' ? [{ ...item, modified: 2, payload: '{}' }] : []
      const options = transport(
        result === 'missing' ? undefined : 2,
        result === 'partial' || result === 'unreadable' ? 1 : 0,
        rows,
      )
      const load = zen
        ? zenSource(options, root, signal, cache)
        : bookmarkSource(
            () => openBookmarkSnapshot(options, root, signal),
            signal,
            () => {},
            cache,
          )
      if (result === 'partial') await assert.rejects(load(), /Incomplete Zen|Only part/)
      else assert.equal((await load()).unreadable, rows.length)
      assert.equal(
        await previewLibrary({ root, cache }, new AbortController().signal, zen),
        undefined,
      )
      // Reusing the mount must not recover a one-shot handoff, even if the
      // next server response has the old timestamp and count.
      const fresh = transport(1, 1, [{ ...item, payload: '{}' }])
      const reopen = zen
        ? zenSource(fresh, root, signal, cache)
        : bookmarkSource(
            () => openBookmarkSnapshot(fresh, root, signal),
            signal,
            () => {},
            cache,
          )
      assert.equal((await reopen()).unreadable, 1)
    }
  })

  test(`${collection} disappearance fences a pending cache write before reopening`, async () => {
    const root = await importRecoveryKey(recoveryKey)
    const signal = new AbortController().signal
    const release = Promise.withResolvers<void>()
    const deleting = Promise.withResolvers<void>()
    let disk: unknown
    let pending = Promise.resolve()
    const cache = {
      read: async () => disk,
      write(_: string, value: unknown) {
        return (pending = release.promise.then(() => {
          disk = value
        }))
      },
      async invalidate() {
        deleting.resolve()
        await pending
        disk = undefined
      },
    }
    let live = transport(1, 1, [item])
    const options: SyncStorageOptions = {
      ...live,
      request: (path, init) => live.request(path, init),
    }
    const load = zen
      ? zenSource(options, root, signal, cache)
      : bookmarkSource(
          () => openBookmarkSnapshot(options, root, signal),
          signal,
          () => {},
          cache,
        )
    await load()
    live = transport(undefined, 0, [])
    const removed = load()
    await deleting.promise
    release.resolve()
    await removed
    await pending
    assert.equal(
      await previewLibrary({ root, cache }, new AbortController().signal, zen),
      undefined,
    )
  })

  test(`${collection} preview timeout during Firefox decoding leaves live reads independent`, async () => {
    const root = await importRecoveryKey(recoveryKey)
    const local = await root.openKeys(keys)
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const slow = {
      ...root,
      openKeys: async () => ({
        ...local,
        async decrypt(name: string, row: StoredRecord) {
          started.resolve()
          await release.promise
          return local.decrypt(name, row)
        },
      }),
    }
    const cache = { read: vi.fn(async () => saved), write: async () => {} }
    const timeout = new AbortController()
    const signal = new AbortController().signal
    const pending = previewLibrary(
      { root: slow, cache, previewSignal: timeout.signal },
      signal,
      zen,
    )
    await started.promise
    timeout.abort()
    try {
      assert.equal(await pending, undefined)
      const options = transport(1, 1, [{ ...item, payload: '{}' }])
      const load = zen
        ? zenSource(options, root, signal, cache)
        : bookmarkSource(
            () => openBookmarkSnapshot(options, root, signal),
            signal,
            () => {},
            cache,
          )
      assert.equal((await load()).unreadable, 1)
      assert.equal(cache.read.mock.calls.length, 1)
    } finally {
      release.resolve()
    }
  })
}

test('live Zen returns before optional cache persistence settles', async () => {
  const db = new Store(':memory:')
  const pending = Promise.withResolvers<void>()
  try {
    const pds = space(did, keyId)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':spaces': {
          modified: 1,
          items: {
            ':work': record(fallback, { id: 'work', kind: 'space', data: { name: 'Work' } }),
          },
        },
      },
    })
    const transport = (await library(db, 'https://storage.example.org', pds))('zen')
    const write = vi.fn(() => pending.promise)
    const load = zenSource(
      transport,
      await importRecoveryKey(recoveryKey),
      new AbortController().signal,
      {
        read: async () => undefined,
        write,
      },
    )
    assert.equal((await load()).spaces[0].label, 'Work')
    assert.equal(write.mock.calls.length, 1)
  } finally {
    pending.resolve()
    await db.close()
  }
})

test('a Zen tombstone delivered without its changed parent cannot poison a later edit', async () => {
  const db = new Store(':memory:')
  try {
    const pds = space(did, keyId)
    const parent = { id: 'work', kind: 'space', data: { name: 'Work', children: ['tab'] } }
    const tab = { id: 'tab', kind: 'tab', data: { tabId: 'tab', workspaceUuid: 'work', url } }
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':spaces': {
          modified: 1,
          items: {
            ':work': record(fallback, parent),
            ':tab': record(fallback, tab),
          },
        },
      },
    })
    const transport = (await library(db, 'https://storage.example.org', pds))('zen')
    const recovery = await importRecoveryKey(recoveryKey)
    let saved: unknown
    const cache = {
      async read() {
        return saved
      },
      async write(_name: string, value: unknown) {
        saved = structuredClone(value)
      },
    }
    let scans = 0
    let dropped = 0
    const mount = () =>
      zenSource(
        {
          ...transport,
          async request(path, init) {
            const response = await transport.request(path, init)
            if (init.method !== 'GET' || !path.startsWith('/storage/spaces?')) return response
            const query = new URL(path, url).searchParams
            if (!query.has('newer')) {
              if (!query.has('offset')) scans++
              return response
            }
            // Simulate a clean end of pagination, including a consistent page
            // count. Both existing IDs changed at the exact same timestamp.
            const rows: StoredRecord[] = await response.json()
            assert.equal(rows.length, 2)
            dropped++
            return Response.json(
              rows.filter((row) => row.id === 'tab'),
              { headers: { 'X-Weave-Records': '1' } },
            )
          },
        },
        recovery,
        new AbortController().signal,
        cache,
      )
    const load = mount()
    const first = await load()
    assert.equal(
      (await first.save(zenChanges(first.records, { type: 'close', id: 'tab' }))).status,
      'committed',
    )
    const closed = await load()
    assert.equal(dropped, 1)
    assert.equal(scans, 2)
    assert.deepEqual(closed.records.get('tab'), { id: 'tab', deleted: true })
    assert.deepEqual(closed.records.get('work'), {
      ...parent,
      data: { name: 'Work', children: [] },
    })
    const reopened = await mount()()
    assert.equal(scans, 2)
    const pin = zenChanges(reopened.records, { type: 'add', parent: 'work', title: 'New', url })
    assert.equal((await reopened.save(pin)).status, 'committed')
    const live = await zenSource(transport, recovery, new AbortController().signal)()
    assert.deepEqual(live.records.get('work'), {
      ...parent,
      data: { name: 'Work', children: [pin[0].id] },
    })
  } finally {
    await db.close()
  }
})

test('large Zen refreshes read only changed records and reconcile physical removals', async () => {
  const db = new Store(':memory:')
  try {
    const pds = space(did, keyId)
    const tab = (id: string, modified: number) =>
      record(
        fallback,
        { id, kind: 'tab', data: { tabId: id, url, title: `Tab ${modified}` } },
        modified,
      )
    const size = 2000
    const rows = Array.from({ length: size }, (_, i) => tab(String(i), 1))
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':spaces': {
          modified: 1,
          items: Object.fromEntries(rows.map((row) => [':' + row.id, row])),
        },
      },
    })
    const transport = (await library(db, 'https://storage.example.org', pds))('zen')
    const controller = new AbortController()
    let requests = 0
    let bytes = 0
    const pages: (string | null)[] = []
    const load = zenSource(
      {
        ...transport,
        async request(path, init) {
          requests++
          if (path.startsWith('/storage/spaces?'))
            pages.push(new URL(path, url).searchParams.get('newer'))
          const response = await transport.request(path, init)
          bytes += (await response.clone().arrayBuffer()).byteLength
          return response
        },
      },
      await importRecoveryKey(recoveryKey),
      controller.signal,
    )
    async function measure() {
      requests = bytes = 0
      const { calls, readBytes } = pds.stats
      const result = await load()
      const traffic = {
        requests,
        bytes,
        calls: pds.stats.calls - calls,
        readBytes: pds.stats.readBytes - readBytes,
      }
      if (process.env.ZEN_TRAFFIC) console.log(traffic)
      return { ...traffic, result, pages: pages.splice(0) }
    }
    const cold = await measure()
    assert.equal(cold.requests, 2 + size / 100)
    assert.equal(cold.result.records.size, size)
    const warm = await measure()
    assert.equal(warm.requests, 2)
    assert.ok(warm.bytes < cold.bytes / 100)
    const changes = ['0', '1', '2']
    const edit = await pds.load({ collection: 'spaces', ids: changes })
    await edit.commit(2, new Map(changes.map((id) => [id, tab(id, 2)])))
    const delta = await measure()
    assert.equal(delta.requests, 4)
    assert.deepEqual(delta.pages, ['1', null])
    assert.ok(delta.bytes < cold.bytes / 100)
    assert.equal(delta.result.records.size, size)
    assert.equal(delta.result.spaces[0].entries.find((row) => row.id === '0')?.label, 'Tab 2')
    const replace = await pds.load({ collection: 'spaces', ids: ['0', 'new'] })
    await replace.commit(
      3,
      new Map<string, StoredRecord | null>([
        ['0', null],
        ['new', tab('new', 3)],
      ]),
    )
    const replaced = await measure()
    assert.deepEqual(replaced.pages, ['2', ...Array(size / 100).fill(null)])
    assert.equal(replaced.result.records.has('0'), false)
    assert.equal(replaced.result.records.has('new'), true)
    controller.abort()
    await assert.rejects(load(), { name: 'AbortError' })
  } finally {
    await db.close()
  }
})

test('Zen pin, move and close preserve encrypted parent order and reject stale edits', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const pds = space(did, keyId)
    const work = {
      id: 'work',
      kind: 'space',
      data: {
        uuid: 'work',
        name: 'Work',
        children: ['folder'],
        theme: { gradient: true },
        containerGuid: 'builtin-2',
      },
    }
    const dir = {
      id: 'folder',
      kind: 'folder',
      data: { workspaceUuid: 'work', folderId: 'folder', children: [] },
    }
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':spaces': {
          modified: 1,
          items: { ':work': record(fallback, work), ':folder': record(fallback, dir) },
        },
      },
    })
    const options = await library(db, origin, pds)
    const recovery = await importRecoveryKey(recoveryKey)
    const controller = new AbortController()
    const { signal } = controller
    const load = bookmarkSource(
      () => openBookmarkSnapshot(options('1'), recovery, signal),
      signal,
      () => {},
    )
    assert.equal((await load()).hasZen, true)
    const zen = options('zen')
    const posts: string[][] = []
    const pages: (string | null)[] = []
    const open = zenSource(
      {
        ...zen,
        request(path, init) {
          if (init.method === 'POST')
            posts.push(JSON.parse(String(init.body)).map((row: { id: string }) => row.id))
          else if (path.startsWith('/storage/spaces?') && !path.includes('offset='))
            pages.push(new URL(path, url).searchParams.get('newer'))
          return zen.request(path, init)
        },
      },
      recovery,
      signal,
    )
    const progress: number[][] = []
    const first = await open((loaded, total) => progress.push([loaded, total ?? -1]))
    assert.deepEqual(progress.at(-1), [2, 2])
    const batch = zenChanges(first.records, {
      type: 'add',
      parent: 'work',
      title: 'Private link',
      url,
    })
    const id = batch[0].id
    await assert.rejects(first.save([...batch, batch[0]]))
    assert.equal(posts.length, 0)
    assert.deepEqual(await first.save(batch), { status: 'committed', id })
    assert.deepEqual(posts, [batch.map((row) => row.id)])
    assert.equal((await first.save(batch)).status, 'conflict')
    assert.doesNotMatch(JSON.stringify((await pds.verify()).state), /Private link/)
    const pinned = await open()
    assert.deepEqual(
      pinned.spaces[0].entries.map((x) => x.id),
      ['folder', id],
    )
    assert.deepEqual(pinned.records.get(id), {
      id,
      kind: 'tab',
      data: {
        tabId: id,
        title: 'Private link',
        url,
        workspaceUuid: 'work',
        containerGuid: 'builtin-2',
        folderId: null,
        pinned: true,
        essential: false,
        icon: null,
        staticLabel: null,
        hasStaticIcon: false,
        defaultContainer: false,
      },
    })
    assert.equal(
      (await pinned.save(zenChanges(pinned.records, { type: 'move', id, parent: 'folder' })))
        .status,
      'committed',
    )
    const moved = await open()
    assert.deepEqual(moved.records.get('work'), work)
    assert.equal(moved.spaces[0].entries[0].entries[0].url, url)
    assert.equal(
      (await moved.save(zenChanges(moved.records, { type: 'close', id }))).status,
      'committed',
    )
    const closed = await open()
    assert.equal(pages.length, 4)
    assert.equal(pages[0], null)
    assert.equal(pages[1], '1')
    assert.ok(Number(pages[3]) > Number(pages[2]) && Number(pages[2]) > 1)
    assert.deepEqual(closed.records.get(id), { id, deleted: true })
    assert.deepEqual(closed.records.get('folder'), dir)
    const beforeLock = posts.length
    const pending = closed.save(batch)
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    assert.equal(posts.length, beforeLock)
  } finally {
    await db.close()
  }
})

test('bookmark edits survive unrelated writes and reject stale trees or rotated keys', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const pds = space(did, keyId)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': {
          modified: 1,
          items: {
            ':toolbar': record(bookmarks, folder),
            ':example_link': record(bookmarks, link),
          },
        },
      },
    })
    const options = await library(db, origin, pds)
    const transport = options('1')
    const storage = createSyncStorage(transport)
    const open = async () => (await createClient({ storage, recoveryKey })).bookmarks
    const first = await open()
    assert.equal((await first.page()).items.length, 2)
    // A background tab sync must not invalidate an open bookmark editor.
    const tabs = await pds.load({ collection: 'tabs', ids: ['device'] })
    await tabs.commit(2, new Map([['device', record(fallback, { id: 'device' }, 2)]]))
    const created = await first.createFolder({ title: 'Trips', parentId: 'toolbar' })
    assert.equal(created.status, 'committed')
    assert.equal((await first.delete(link.id)).status, 'conflict')
    assert.equal((await (await open()).move(link.id, { parentId: created.id })).status, 'committed')
    const after = await open()
    assert.deepEqual((await after.get(created.id))?.value, {
      kind: 'folder',
      title: 'Trips',
      parentId: 'toolbar',
      children: [link.id],
    })
    assert.equal((await after.delete(link.id)).status, 'committed')
    assert.equal((await (await open()).get(link.id))?.value.kind, 'deleted')
    // The viewer still has the snapshot from before another client deleted a link.
    const added = await addBookmark(after, open, { title: 'Packing', url, parentId: created.id })
    assert.equal(added.status, 'committed')
    const latest = await open()
    const trips = (await latest.get(created.id))?.value
    assert.ok(trips?.kind === 'folder')
    assert.deepEqual(trips.children, [added.id])
    assert.equal((await latest.get(added.id))?.value.kind, 'bookmark')

    const lostReceipt = createSyncStorage({
      ...transport,
      async request(path, init) {
        const response = await transport.request(path, init)
        if (init.method === 'POST') throw new Error('Disconnected after publication')
        return response
      },
    })
    const disconnected = await createClient({ storage: lostReceipt, recoveryKey })
    const uncertain = await addBookmark(disconnected.bookmarks, open, {
      title: 'Map',
      url,
      parentId: created.id,
    })
    assert.equal(uncertain.status, 'unknown')
    const final = (await (await open()).get(created.id))?.value
    assert.ok(final?.kind === 'folder')
    assert.equal(final.children.length, 2)
    const beforeRotation = await open()
    const bundle = await pds.load({ collection: 'crypto', ids: ['keys'] })
    const modified = bundle.state.modified + 1
    await bundle.commit(modified, new Map([['keys', { ...keys, modified }]]))
    assert.equal((await beforeRotation.update(added.id, { title: 'Outdated' })).status, 'conflict')
  } finally {
    await db.close()
  }
})

test('bookmark metadata conditions ignore unrelated Sync activity in both libraries', async () => {
  const db = new Store(':memory:')
  try {
    const pds = space(did, keyId)
    const options = await library(db, 'https://storage.example.org', pds)
    const read = (scope: '1' | 'zen', headers = {}) =>
      options(scope).request('/info/collections', { method: 'GET', headers })
    for (const scope of ['1', 'zen'] as const) {
      assert.equal((await read(scope)).headers.get('x-last-modified'), '0.00')
    }
    // Bookmark metadata also advertises Zen; Zen metadata omits bookmarks.
    for (const [collection, modified, bookmarkTime, zenTime] of [
      ['crypto', 1, 1, 1],
      ['spaces', 2, 2, 2],
      ['bookmarks', 3, 3, 2],
      ['history', 4, 3, 2],
    ] as const) {
      const store = await pds.load({ collection, ids: ['row'] })
      await store.commit(modified, new Map([['row', { id: 'row', modified, payload: 'opaque' }]]))
      for (const [scope, visible] of [
        ['1', bookmarkTime],
        ['zen', zenTime],
      ] as const) {
        const response = await read(scope)
        assert.equal(response.headers.get('x-last-modified'), visible.toFixed(2))
        assert.equal((await read(scope, { 'x-if-modified-since': String(visible) })).status, 304)
        assert.equal((await read(scope, { 'x-if-unmodified-since': String(visible) })).status, 200)
        assert.equal(
          (await read(scope, { 'x-if-unmodified-since': String(visible - 1) })).status,
          412,
        )
      }
    }
  } finally {
    await db.close()
  }
})

test('rotating keys invalidates cached bookmarks even when their count and timestamp are unchanged', async () => {
  const db = new Store(':memory:')
  try {
    const pds = space(did, keyId)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': { modified: 1, items: { ':example_link': record(bookmarks, link) } },
      },
    })
    const options = await library(db, 'https://storage.example.org', pds)
    const recovery = await importRecoveryKey(recoveryKey)
    const signal = new AbortController().signal
    const load = bookmarkSource(
      () => openBookmarkSnapshot(options('1'), recovery, signal),
      signal,
      () => {},
    )
    assert.equal([...(await load()).rows].length, 1)
    const bundle = await pds.load({ collection: 'crypto', ids: ['keys'] })
    await bundle.commit(
      2,
      new Map([['keys', record(root, { id: 'keys', default: pair(fallback) }, 2)]]),
    )
    const refreshed = await load()
    assert.equal(refreshed.unreadable, 1)
    assert.deepEqual([...refreshed.rows], [])
  } finally {
    await db.close()
  }
})

test('bookmark viewer restarts a stale page, merges updates and notices physical removals and unreadable rows', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const pds = space(did, keyId)
    const links = Array.from({ length: 120 }, (_, i) =>
      record(bookmarks, { ...link, id: String(i).padStart(12, '0') }),
    )
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': {
          modified: 1,
          items: Object.fromEntries(links.map((row) => [':' + row.id, row])),
        },
      },
    })
    const options = await library(db, origin, pds)
    const transport = options('1')
    const recovery = await importRecoveryKey(recoveryKey)
    const id = links[0].id
    const change = async (time: number, row: StoredRecord | null) => {
      const store = await pds.load({ collection: 'bookmarks', ids: [id] })
      await store.commit(time, new Map([[id, row]]))
    }
    let interrupt = true
    const signal = new AbortController().signal
    const concurrent: SyncStorageOptions = {
      ...transport,
      async request(path, init) {
        if (interrupt && path.includes('offset=')) {
          interrupt = false
          await change(2, record(bookmarks, { ...link, id, title: 'Concurrent' }, 2))
        }
        return transport.request(path, init)
      },
    }
    const load = bookmarkSource(
      () => openBookmarkSnapshot(concurrent, recovery, signal),
      signal,
      () => {},
    )
    const initial = [...(await load()).rows]
    assert.equal(initial.length, 120)
    assert.deepEqual(initial.find((row) => row.id === id)?.value, {
      kind: 'bookmark',
      title: 'Concurrent',
      url,
      parentId: 'toolbar',
    })
    await change(3, record(bookmarks, { id, deleted: true }, 3))
    const updated = [...(await load()).rows]
    assert.equal(updated.length, 120)
    assert.equal(updated.find((row) => row.id === id)?.value.kind, 'deleted')
    await change(4, null)
    assert.equal([...(await load()).rows].length, 119)
    await change(5, record(fallback, { ...link, id }, 5))
    const partial = await load()
    assert.equal(partial.unreadable, 1)
    assert.equal([...partial.rows].length, 119)
  } finally {
    await db.close()
  }
})

test('signed SDK reads and atomic writes round-trip through the Sync backend and Space', async () => {
  const db = new Store(':memory:')
  try {
    const origin = 'https://storage.example.org'
    const issue = await testDevice(db, origin, did, keyId)
    const pds = space(did, keyId)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': {
          modified: 1,
          items: {
            ':toolbar': record(bookmarks, folder),
            ':example_link': record(bookmarks, link),
          },
        },
      },
    })
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    const storage = createTokenStorage(await issue(), (url, init) => app.request(String(url), init))
    const open = () => createClient({ storage, recoveryKey })
    const initial = await open()
    assert.equal(initial.collections.get('bookmarks'), 1)
    assert.equal(await initial.bookmarks.get('absent'), undefined)
    const first = await initial.bookmarks.page({ limit: 1 })
    assert.ok(first.next)
    const second = await initial.bookmarks.page({ cursor: first.next })
    assert.equal(second.items.length, 1)
    assert.notEqual(first.items[0].id, second.items[0].id)
    const result = await initial.bookmarks.create({ parentId: 'toolbar', url, title: 'New' })
    assert.equal(result.status, 'committed')
    await assert.rejects(initial.bookmarks.page({ cursor: first.next }), SyncConflictError)
    assert.deepEqual(await initial.bookmarks.update(link.id, { title: 'Stale' }), {
      status: 'conflict',
    })
    const created = await open()
    const changed = []
    for await (const row of created.bookmarks.scan({ after: 1, pageSize: 1 })) changed.push(row.id)
    assert.deepEqual(changed.sort(), ['toolbar', result.id].sort())
    assert.deepEqual(
      (await created.bookmarks.page({ after: created.collections.get('bookmarks') })).items,
      [],
    )
    const rows = await created.bookmarks.getMany(['toolbar', result.id])
    assert.deepEqual(rows.get('toolbar')?.value, {
      kind: 'folder',
      title: 'Toolbar',
      children: [link.id, result.id],
    })
    const original = rows.get(result.id)?.value
    assert.ok(original?.kind === 'bookmark' && original.dateAdded)
    assert.equal(
      (await created.bookmarks.update(result.id, { title: 'Edited' })).status,
      'committed',
    )
    const edited = await open()
    assert.deepEqual((await edited.bookmarks.get(result.id))?.value, {
      kind: 'bookmark',
      dateAdded: original.dateAdded,
      parentId: 'toolbar',
      title: 'Edited',
      url,
    })
    assert.equal((await edited.bookmarks.delete(result.id)).status, 'committed')
    const after = await (await open()).bookmarks.getMany(['toolbar', result.id])
    assert.deepEqual(after.get('toolbar')?.value, {
      kind: 'folder',
      title: 'Toolbar',
      children: [link.id],
    })
    assert.equal(after.get(result.id)?.value.kind, 'deleted')
    const newFolder = await (
      await open()
    ).bookmarks.createFolder({
      parentId: 'toolbar',
      title: 'Reading',
      position: 0,
    })
    assert.equal(newFolder.status, 'committed')
    const beforeMove = await open()
    const toolbar = (await beforeMove.bookmarks.get('toolbar'))!.value
    assert.ok(toolbar.kind === 'folder')
    assert.deepEqual(toolbar.children, [newFolder.id, link.id])
    assert.equal(
      (await beforeMove.bookmarks.move(link.id, { parentId: newFolder.id })).status,
      'committed',
    )
    const moved = await (
      await open()
    )
      .collection('bookmarks')
      .getMany(['toolbar', link.id, newFolder.id])
    assert.deepEqual(moved.get('toolbar')?.value, { ...folder, children: [newFolder.id] })
    assert.deepEqual(moved.get(link.id)?.value, {
      ...link,
      parentid: newFolder.id,
      parentName: 'Reading',
    })
    const reading = moved.get(newFolder.id)?.value
    assert.ok(reading && typeof reading === 'object' && 'children' in reading)
    assert.deepEqual(reading.children, [link.id])
    const form = await (await open()).forms.create({ name: 'city', value: 'Tokyo' })
    assert.equal(form.status, 'committed')
    assert.deepEqual((await (await open()).forms.get(form.id))?.value, {
      kind: 'form',
      name: 'city',
      value: 'Tokyo',
    })
  } finally {
    await db.close()
  }
})

function fixture(collections: Record<string, StoredRecord[]> = {}) {
  let head: Record<string, StoredRecord[]> = { crypto: [keys], ...collections }
  const batches: ConditionalBatch[] = []
  const pages: string[] = []
  const reads: string[] = []
  let version = 1
  const storage: Storage = {
    async open(requested) {
      assert.equal(requested, keyId)
      const pinned = head
      const revision = String(version)
      return {
        did,
        keyId,
        revision,
        collections: new Map(
          Object.entries(pinned).map(([name, rows]) => [name, rows[0]?.modified ?? 0]),
        ),
        async getMany(name, ids) {
          reads.push(name)
          return new Map(
            (pinned[name] ?? []).filter((row) => ids.includes(row.id)).map((row) => [row.id, row]),
          )
        },
        async page(name, options) {
          pages.push(name)
          const rows = (pinned[name] ?? []).filter((row) => row.modified > (options?.after ?? -1))
          const token = (offset: number) => `${revision}:${name}:${offset}`
          const start =
            options?.cursor === undefined
              ? 0
              : rows.findIndex((_, i) => token(i) === options.cursor)
          if (start < 0) throw new Error('Invalid continuation')
          const items = rows.slice(start, start + Math.min(2, options?.limit ?? 2))
          const end = start + items.length
          return { items, ...(end < rows.length && { next: token(end) }) }
        },
        async commit(batch) {
          batches.push(batch)
          assert.equal(batch[sealed], true)
          assert.equal(batch.did, did)
          assert.equal(batch.keyId, keyId)
          const name = batch.collection
          assert.equal(batch.ifRevision, revision)
          if (revision !== String(version)) return { status: 'conflict' }
          const modified = ++version
          const changed = batch.records.map((row) => {
            const { ciphertext, hmac } = JSON.parse(row.payload)
            assert.equal(
              hmac,
              createHmac('sha256', (name === 'bookmarks' ? bookmarks : fallback).subarray(32))
                .update(ciphertext)
                .digest('hex'),
            )
            return { ...row, modified }
          })
          const unchanged = (head[name] ?? []).filter(
            (row) => !changed.some((item) => item.id === row.id),
          )
          head = { ...head, [name]: [...changed, ...unchanged] }
          return { status: 'committed', id: batch.targetId }
        },
      }
    },
  }
  return {
    storage,
    open: (signal?: AbortSignal) => createClient({ storage, recoveryKey, signal }),
    pages,
    reads,
    batches,
  }
}

const rows = [
  { ...record(bookmarks, link, 3), sortindex: 17 },
  record(bookmarks, { id: 'old', deleted: true }, 2),
  record(bookmarks, { id: 'future', type: 'new-type' }, 2),
  record(bookmarks, { id: 'divider', type: 'separator', parentid: folder.id }),
]

test('scan page size is independent of the total limit', async () => {
  const { open, pages } = fixture({ bookmarks: rows })
  const client = await open()
  const ids = []
  for await (const row of client.bookmarks.scan({ pageSize: 1, limit: 3 })) ids.push(row.id)
  assert.deepEqual(
    ids,
    rows.slice(0, 3).map((row) => row.id),
  )
  assert.equal(pages.length, 3)
})

test('opening reads only crypto/keys; scan pulls short pages on demand and counts every row', async () => {
  const { open, reads, pages } = fixture({ bookmarks: rows })
  const client = await open()
  assert.equal(client.did, did)
  assert.equal(client.revision, '1')
  assert.deepEqual(reads, ['crypto'])
  const scan = client.bookmarks.scan()
  assert.equal(pages.length, 0)
  for await (const row of scan) {
    assert.deepEqual(row, {
      id: link.id,
      modified: 3,
      sortindex: 17,
      value: { kind: 'bookmark', title: link.title, url, parentId: folder.id },
    })
    break
  }
  assert.deepEqual(pages, ['bookmarks'])
  const seen = []
  for await (const row of client.bookmarks.scan({ limit: 3 })) seen.push([row.id, row.value.kind])
  assert.deepEqual(seen, [
    [link.id, 'bookmark'],
    ['old', 'deleted'],
    ['future', 'unsupported'],
  ])
  assert.equal(pages.length, 3)
})

test('page preserves opaque continuations, propagates cursor errors and ends at exhaustion', async () => {
  const { bookmarks, history } = await fixture({ bookmarks: rows }).open()
  const first = await bookmarks.page({ limit: 1 })
  assert.equal(first.items.length, 1)
  assert.ok(first.next)
  await assert.rejects(history.page({ cursor: first.next }), /Invalid continuation/)
  const second = await bookmarks.page({ cursor: first.next, limit: 10 })
  assert.deepEqual(
    second.items.map((row) => row.value),
    [{ kind: 'deleted' }, { kind: 'unsupported' }],
  )
  assert.ok(second.next)
  const last = await bookmarks.page({ cursor: second.next })
  assert.deepEqual(last.items[0].value, { kind: 'separator', parentId: folder.id })
  assert.equal(last.next, undefined)
  for (const limit of [0, -1, 1.5, Infinity])
    await assert.rejects(async () => bookmarks.page({ limit }))
})

test('abort stops a scan even inside a fetched page and prevents subsequent reads', async () => {
  const { open, pages, reads } = fixture({ bookmarks: rows })
  const controller = new AbortController()
  const { signal } = controller
  const client = await open()
  const iterator = client.bookmarks.scan({ signal })[Symbol.asyncIterator]()
  assert.equal((await iterator.next()).done, false)
  controller.abort()
  await assert.rejects(iterator.next(), { name: 'AbortError' })
  await assert.rejects(client.bookmarks.page({ signal }), { name: 'AbortError' })
  await assert.rejects(client.bookmarks.getMany([link.id], { signal }), { name: 'AbortError' })
  await assert.rejects(open(signal), { name: 'AbortError' })
  assert.deepEqual(pages, ['bookmarks'])
  assert.deepEqual(reads, ['crypto'])
})

test('typed reads decode engine fields; generic collections retain unknown fields', async () => {
  const date = 1700000000000123
  const custom = { id: 'custom', nested: { ok: true } }
  const client = await fixture({
    history: [record(fallback, { id: 'h', histUri: url, visits: [{ date, type: 2 }] })],
    tabs: [record(fallback, { id: 't', clientName: 'Phone', tabs: [{ urlHistory: [url] }] })],
    passwords: [
      record(fallback, { id: 'p', hostname: url, username: 'alice', password: 'secret' }),
    ],
    custom: [record(fallback, custom)],
  }).open()
  assert.deepEqual((await client.history.page()).items[0].value, {
    kind: 'history',
    url,
    visits: [{ dateMicros: date, type: 2 }],
  })
  assert.deepEqual((await client.tabs.page()).items[0].value, {
    kind: 'tabs',
    clientName: 'Phone',
    tabs: [{ title: '', urlHistory: [url] }],
  })
  const passwords = await client.passwords.getMany(['missing', 'p', 'p'])
  assert.equal(passwords.size, 1)
  assert.deepEqual(passwords.get('p')?.value, {
    kind: 'password',
    hostname: url,
    username: 'alice',
    password: 'secret',
  })
  assert.deepEqual((await client.collection('custom').page()).items[0].value, custom)
})

test('missing keys, failed authentication and malformed known variants reject instead of dropping rows', async () => {
  await assert.rejects(fixture({ crypto: [] }).open())
  const snapshot = await fixture().storage.open(keyId)
  await assert.rejects(
    createClient({
      storage: {
        async open() {
          return { ...snapshot, keyId: 'other' }
        },
      },
      recoveryKey,
    }),
  )
  for (const bad of [record(fallback, link), record(bookmarks, { ...link, bmkUri: 42 })]) {
    const client = await fixture({ bookmarks: [bad] }).open()
    await assert.rejects(client.bookmarks.page())
    await assert.rejects(client.bookmarks.getMany([link.id]))
    await assert.rejects(client.bookmarks.scan()[Symbol.asyncIterator]().next())
  }
})

test('bookmark writes reject unsupported targets and never retry ambiguous commits', async () => {
  const other = { id: 'example_item', type: 'future' }
  const { storage } = fixture({ bookmarks: [record(bookmarks, other), record(bookmarks, link)] })
  const snapshot = await storage.open(keyId)
  let attempts = 0
  snapshot.commit = async () => {
    attempts++
    return { status: 'unknown' }
  }
  const client = await createClient({ storage: { open: async () => snapshot }, recoveryKey })
  await assert.rejects(client.bookmarks.update(other.id, { title: 'Changed' }))
  await assert.rejects(client.bookmarks.delete(other.id))
  await assert.rejects(client.bookmarks.update(link.id, { url: 'javascript:void(0)' }))
  assert.equal(attempts, 0)
  assert.deepEqual(await client.bookmarks.update(link.id, { url: url + 'changed' }), {
    status: 'unknown',
  })
  assert.equal(attempts, 1)
})

test('typed collections create, patch and tombstone encrypted records without scanning', async () => {
  const { open, batches, pages } = fixture()
  async function roundtrip(
    key:
      | 'forms'
      | 'history'
      | 'passwords'
      | 'tabs'
      | 'preferences'
      | 'extensions'
      | 'creditCards'
      | 'addresses',
    name: string,
    create: (client: Client) => Promise<WriteResult>,
    patch: (client: Client, id: string) => Promise<WriteResult>,
    verify: (raw: Record<string, unknown>) => void,
    ttl?: number,
  ) {
    const start = await open()
    const result = await create(start)
    assert.equal(result.status, 'committed')
    const { id } = result
    assert.equal(batches.at(-1)?.collection, name)
    assert.equal(batches.at(-1)?.records[0].ttl, ttl)
    const fresh = await open()
    const before = (await fresh[key].get(id))!.value
    assert.notEqual(before.kind, 'unsupported')
    assert.deepEqual(await patch(fresh, id), { status: 'committed', id })
    assert.equal(batches.at(-1)?.records[0].ttl, ttl)
    const edited = await open()
    assert.notDeepEqual((await edited[key].get(id))?.value, before)
    verify((await edited.collection(name).get(id))?.value as Record<string, unknown>)
    assert.deepEqual(await edited[key].delete(id), { status: 'committed', id })
    assert.equal(batches.at(-1)?.records[0].ttl, ttl)
    const deleted = await open()
    assert.deepEqual((await deleted[key].get(id))?.value, { kind: 'deleted' })
    assert.deepEqual((await deleted.collection(name).get(id))?.value, { id, deleted: true })
    await assert.rejects(patch(deleted, id))
  }
  await roundtrip(
    'forms',
    'forms',
    (c) => c.forms.create({ name: 'city', value: 'Tokyo' }),
    (c, id) => c.forms.update(id, { value: 'Kyoto' }),
    (r) => assert.equal(r.value, 'Kyoto'),
    94608000,
  )
  await roundtrip(
    'history',
    'history',
    (c) => c.history.create({ url, visits: [{ dateMicros: 1700000000000000, type: 1 }] }),
    (c, id) => c.history.update(id, { title: 'Visited' }),
    (r) => {
      assert.equal(r.histUri, url)
      assert.deepEqual(r.visits, [{ date: 1700000000000000, type: 1 }])
    },
    5184000,
  )
  await roundtrip(
    'tabs',
    'tabs',
    (c) =>
      c.tabs.create({
        id: 'device',
        clientName: 'Browser',
        tabs: [{ title: 'Tab', urlHistory: [url], lastUsed: 123 }],
      }),
    (c, id) => c.tabs.update(id, { clientName: 'Phone' }),
    (r) => {
      assert.equal(r.id, 'device')
      assert.deepEqual(r.tabs, [{ title: 'Tab', urlHistory: [url], lastUsed: 123 }])
    },
    15552000,
  )
  await roundtrip(
    'passwords',
    'passwords',
    (c) =>
      c.passwords.create({ hostname: 'https://example.org', username: 'alice', password: 'first' }),
    (c, id) => c.passwords.update(id, { password: 'second' }),
    (r) => {
      assert.match(String(r.id), /^\{[a-f0-9-]{36}\}$/)
      assert.equal(r.password, 'second')
      assert.equal(r.formSubmitURL, '')
      assert.ok(Number.isSafeInteger(r.timePasswordChanged))
    },
  )
  await roundtrip(
    'preferences',
    'prefs',
    (c) => c.preferences.create({ value: { one: true, two: 'abc' } }),
    (c, id) => c.preferences.update(id, { value: { one: null } }),
    (r) => {
      assert.equal(atob(String(r.id)), '{ec8030f7-c20a-464f-9b0e-13a3a9e97384}')
      assert.deepEqual(r.value, { one: null, two: 'abc' })
    },
  )
  await roundtrip(
    'extensions',
    'addons',
    (c) => c.extensions.create({ addonID: 'example@example.org', enabled: true }),
    (c, id) => c.extensions.update(id, { enabled: false }),
    (r) => {
      assert.equal(r.source, 'amo')
      assert.equal(r.enabled, false)
    },
  )
  await roundtrip(
    'addresses',
    'addresses',
    (c) => c.addresses.create({ name: 'Alice', 'postal-code': '12345' }),
    (c, id) => c.addresses.update(id, { country: 'US' }),
    (r) => {
      assert.deepEqual((r.entry as { version: number }).version, 1)
      assert.equal((r.entry as { 'postal-code': string })['postal-code'], '12345')
    },
  )
  await roundtrip(
    'creditCards',
    'creditcards',
    (c) =>
      c.creditCards.create({
        'cc-number': '4111111111111111',
        'cc-exp-month': 5,
        'cc-exp-year': 2030,
      }),
    (c, id) => c.creditCards.update(id, { 'cc-exp-year': 2032 }),
    (r) => {
      assert.equal((r.entry as { version: number }).version, 3)
      assert.equal((r.entry as { 'cc-exp-year': number })['cc-exp-year'], 2032)
    },
  )
  assert.equal(batches.length, 24)
  assert.equal(pages.length, 0)
})

test('malformed decrypted fields do not escape through validation errors', async () => {
  const { open } = fixture({
    passwords: [
      record(fallback, { id: 'bad', hostname: url, password: { secret: 'private-value' } }),
    ],
  })
  const client = await open()
  await assert.rejects(client.passwords.get('bad'), (error: unknown) => {
    assert.ok(error instanceof Error)
    const report = [String(error), error.stack, String(error.cause), JSON.stringify(error)]
    assert.doesNotMatch(report.join('\n'), /private-value/)
    return true
  })
})

test('a device can republish its tab snapshot only after an authenticated tombstone', async () => {
  const { open } = fixture()
  const input = { id: 'device', clientName: 'Browser', tabs: [] }
  assert.equal((await (await open()).tabs.create(input)).status, 'committed')
  const active = await open()
  await assert.rejects(active.tabs.create(input), /already exists/)
  assert.equal((await active.tabs.delete(input.id)).status, 'committed')
  assert.deepEqual(await (await open()).tabs.create(input), { status: 'committed', id: input.id })
})

test('custom writes guard reserved collections, IDs, collisions and stale revisions', async () => {
  const { open, batches } = fixture()
  const initial = await open()
  for (const name of [
    'crypto',
    'meta',
    'bookmarks',
    'passwords',
    'prefs',
    'addons',
    'clients',
    '../escape',
  ])
    assert.throws(() => initial.custom(name))
  const records = initial.custom('notes')
  await assert.rejects(records.update('missing', { title: 'x' }))
  assert.deepEqual(await records.create({ id: 'a', title: 'old', nested: [1, null] }), {
    status: 'committed',
    id: 'a',
  })
  assert.deepEqual(await records.create({ id: 'b' }), { status: 'conflict' })
  const fresh = (await open()).custom('notes')
  await assert.rejects(fresh.create({ id: 'a' }))
  await assert.rejects(fresh.update('a', { id: 'b' }))
  await assert.rejects(fresh.update('a', { deleted: true }))
  assert.equal((await fresh.update('a', { title: 'new' })).status, 'committed')
  const edited = (await open()).custom('notes')
  assert.deepEqual((await edited.get('a'))?.value, { id: 'a', title: 'new', nested: [1, null] })
  assert.equal((await edited.delete('a')).status, 'committed')
  assert.deepEqual((await (await open()).custom('notes').get('a'))?.value, {
    id: 'a',
    deleted: true,
  })
  assert.equal(batches.length, 4)
})

test('unsupported versions and malformed writes fail before publishing; nested metadata survives edits', async () => {
  const { open, batches } = fixture({
    addresses: [
      record(fallback, { id: 'future', entry: { version: 5 } }),
      record(fallback, {
        id: 'old',
        extra: true,
        entry: { version: 1, name: 'Alice', unknown: 7 },
      }),
    ],
  })
  const c = await open()
  await assert.rejects(c.addresses.delete('future'))
  await assert.rejects(c.addresses.update('future', { country: 'US' }))
  await assert.rejects(
    c.tabs.create({ id: 'device', clientName: 'Phone', tabs: [{ title: 'bad', urlHistory: [] }] }),
  )
  await assert.rejects(
    c.passwords.create({
      hostname: url,
      username: '',
      password: 'x',
      httpRealm: 'realm',
      formSubmitURL: url,
    }),
  )
  await assert.rejects(
    c.creditCards.create({
      'cc-exp-year': 2030,
      'cc-exp-month': 13,
      'cc-number': '4111111111111111',
    }),
  )
  await assert.rejects(c.history.create({ url, visits: [{ dateMicros: -1, type: 1 }] }))
  assert.equal(batches.length, 0)
  await c.addresses.update('old', { name: 'Bob' })
  const raw = (await (await open()).collection('addresses').get('old'))?.value as {
    extra: boolean
    entry: { unknown: number }
  }
  assert.equal(raw.extra, true)
  assert.equal(raw.entry.unknown, 7)
})

test('bookmark edits round-trip through encrypted conditional batches and pinned revisions', async () => {
  const { open, batches } = fixture({
    bookmarks: [record(bookmarks, folder), record(bookmarks, link)],
  })
  const first = await open()
  await assert.rejects(first.bookmarks.delete(folder.id))
  assert.equal(batches.length, 0)
  assert.deepEqual(await first.bookmarks.update(link.id, { title: 'Updated' }), {
    status: 'committed',
    id: link.id,
  })
  assert.deepEqual(await first.bookmarks.update(link.id, { title: 'Stale' }), {
    status: 'conflict',
  })
  assert.equal(batches.length, 2)
  const second = await open()
  const raw = await second.collection('bookmarks').getMany([link.id])
  assert.deepEqual(raw.get(link.id)?.value, { ...link, title: 'Updated' })
  const input = { parentId: folder.id, title: 'New', url }
  const result = await second.bookmarks.create(input)
  assert.equal(result.status, 'committed')
  const { id } = result
  assert.deepEqual(batches[2].records.map((row) => row.id).sort(), [folder.id, id].sort())
  const third = await open()
  const created = await third.bookmarks.getMany([folder.id, id])
  const value = created.get(id)?.value
  assert.ok(value?.kind === 'bookmark' && value.dateAdded && value.dateAdded <= Date.now())
  assert.deepEqual(value, { kind: 'bookmark', dateAdded: value.dateAdded, ...input })
  assert.deepEqual(created.get(folder.id)?.value, {
    kind: 'folder',
    title: folder.title,
    children: [link.id, id],
  })
  assert.deepEqual(await third.bookmarks.delete(id), { status: 'committed', id })
  assert.deepEqual(batches[3].records.map((row) => row.id).sort(), [folder.id, id].sort())
  const fourth = await open()
  const deleted = await fourth.collection('bookmarks').getMany([folder.id, id])
  assert.deepEqual(deleted.get(id)?.value, { id, deleted: true })
  assert.deepEqual(deleted.get(folder.id)?.value, folder)
})
