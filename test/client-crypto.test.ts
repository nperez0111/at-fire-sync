import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { test, vi } from 'vitest'
import { deriveKeyId, unlock } from '../packages/client/crypto.ts'
// @ts-expect-error Browser entrypoint is plain JS.
import { derive } from '../src/client/keys.js'
// @ts-expect-error Browser session is plain JS.
import { createExplorer } from '../src/client/records-session.js'

const root = randomBytes(64)
const saved = '1700000000000-' + root.toString('base64url')
const fallback = randomBytes(64)
const bookmarks = randomBytes(64)
const link = { id: 'example', title: '星 🌍', bmkUri: 'https://example.org/' }

function pair(key: Buffer) {
  return [key.subarray(0, 32).toString('base64'), key.subarray(32).toString('base64')]
}

// Independent Sync wire format, as in portable.test.ts and desktop-offline.ts.
function seal(key: Buffer, id: string, value: unknown, iv = randomBytes(16)) {
  const cipher = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
  const clear = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))
  const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()]).toString('base64')
  const hmac = createHmac('sha256', key.subarray(32)).update(ciphertext).digest('hex')
  const payload = JSON.stringify({ ciphertext, IV: iv.toString('base64'), hmac })
  return { id, modified: 1, payload }
}

const bundle = { id: 'keys', default: pair(fallback), collections: { bookmarks: pair(bookmarks) } }
const keys = seal(root, 'keys', bundle)

test('record browser refreshes stale pages with rotated keys and clears data on lock', async () => {
  const rotated = randomBytes(64)
  const newer = seal(root, 'keys', { id: 'keys', default: pair(rotated) })
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ bookmarks: 1 }, { headers: { 'X-AT-Sync-Revision': 'one' } }),
    )
    .mockResolvedValueOnce(Response.json([keys]))
    .mockResolvedValueOnce(
      Response.json([seal(bookmarks, link.id, link)], { headers: { 'X-Weave-Next-Offset': '1' } }),
    )
    .mockResolvedValueOnce(
      Response.json([seal(bookmarks, 'second', { ...link, id: 'second' })], {
        headers: { 'X-Weave-Next-Offset': '2' },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 412 }))
    .mockResolvedValueOnce(
      Response.json(
        { bookmarks: 2, crypto: 2, spaces: 2 },
        { headers: { 'X-AT-Sync-Revision': 'two' } },
      ),
    )
    .mockResolvedValueOnce(Response.json([newer]))
    .mockResolvedValueOnce(Response.json([seal(rotated, link.id, { ...link, title: 'Updated' })]))
    .mockResolvedValueOnce(
      Response.json([
        seal(rotated, 'tab1', { id: 'tab1', kind: 'tab', data: { title: 'Example' } }),
      ]),
    )
    .mockResolvedValueOnce(Response.json([newer, { id: 'other', modified: 2, payload: 'opaque' }]))
  const { kid, proof } = await derive(/^(\d{13})-([\w-]{86})$/.exec(saved))
  type View = { names?: string[]; name?: string; json?: string; more?: boolean; message: string }
  let view: View = { message: '' }
  const explorer = createExplorer(
    { did: 'did:plc:test', accountBinding: 'fixture', keyId: kid },
    (next: View) => {
      view = next
    },
  )
  const records = () => JSON.parse(view.json!)
  vi.stubGlobal('fetch', request)
  try {
    await explorer.open(saved)
    assert.deepEqual(view.names, ['bookmarks', 'crypto'])
    await explorer.show('first', 'bookmarks')
    assert.equal(records()[0].value.title, link.title)
    assert.match(request.mock.calls[2][0], /[?&]limit=25(?:&|$)/)
    await explorer.show('append')
    assert.deepEqual(
      records().map((row: { id: string }) => row.id),
      [link.id, 'second'],
    )
    assert.equal(view.more, true)
    await explorer.show('append')
    assert.equal(records().length, 1)
    assert.equal(records()[0].value.title, 'Updated')
    assert.match(view.message, /Space changed/)
    assert.doesNotMatch(request.mock.calls[7][0], /offset=/)
    assert.equal(view.more, false)
    await explorer.show('first', 'spaces')
    assert.equal(records()[0].value.data.title, 'Example')
    await explorer.show('first', 'crypto')
    assert.equal(view.name, 'crypto')
    const rows = records()
    assert.deepEqual(rows[0].value, { id: 'keys', default: pair(rotated) })
    assert.equal(rows[1].payload, 'opaque')
    assert.match(rows[1].error, /decode or verify/)
    for (const [url, options] of request.mock.calls) {
      assert.match(url, /^\/settings\/records\//)
      assert.equal(options.method, 'GET')
      assert.equal(options.mode, 'same-origin')
      assert.equal(options.redirect, 'error')
      assert.deepEqual(options.headers, {
        'x-account-binding': 'fixture',
        'x-sync-key-id': kid,
        'x-sync-proof': proof,
      })
    }
    explorer.lock()
    assert.deepEqual(view, { message: '' })
  } finally {
    explorer.dispose()
    vi.unstubAllGlobals()
  }
})

test('record browser explains a blocked read without echoing private server details', async () => {
  const update = vi.fn()
  const reader = createExplorer({ did: 'did:plc:test', accountBinding: 'fixture' }, update)
  vi.stubGlobal('fetch', async () =>
    Response.json({ code: 'reset_in_progress', detail: saved }, { status: 409 }),
  )
  try {
    await reader.open(saved)
    const view = update.mock.lastCall![0]
    assert.match(view.message, /reset/i)
    assert.ok(!view.message.includes(saved))
    assert.equal(view.json, undefined)
  } finally {
    reader.dispose()
    vi.unstubAllGlobals()
  }
})

test('record browser rejects a mismatched account locally and ignores late reads after locking', async () => {
  const request = vi.fn()
  const update = vi.fn()
  const account = { did: 'did:plc:test', accountBinding: 'fixture', keyId: 'wrong' }
  const explorer = createExplorer(account, update)
  const reader = createExplorer({ ...account, keyId: await deriveKeyId(saved) }, update)
  vi.stubGlobal('fetch', request)
  try {
    await explorer.open(saved)
    assert.match(update.mock.lastCall![0].message, /doesn’t match/)
    assert.equal(request.mock.calls.length, 0)
    request
      .mockResolvedValueOnce(
        Response.json({ bookmarks: 1 }, { headers: { 'X-AT-Sync-Revision': 'one' } }),
      )
      .mockResolvedValueOnce(Response.json([keys]))
    await reader.open(saved)
    request.mockResolvedValueOnce(Response.json([seal(bookmarks, link.id, link)]))
    const read = reader.show('first', 'bookmarks')
    reader.lock()
    assert.equal(request.mock.lastCall![1].signal.aborted, true)
    await read
    assert.deepEqual(update.mock.lastCall, [{ message: '' }])
  } finally {
    reader.dispose()
    explorer.dispose()
    vi.unstubAllGlobals()
  }
})

test('key ID matches browser sign-in and requires one canonical recovery key', async () => {
  const { kid } = await derive(/^(\d{13})-([\w-]{86})$/.exec(saved))
  assert.equal(await deriveKeyId(saved), kid)
  for (const invalid of [saved.slice(14), saved + '=', saved.slice(1), saved.slice(0, -1) + 'B']) {
    await assert.rejects(deriveKeyId(invalid))
    await assert.rejects(unlock(invalid, keys))
  }
})

test('unlock rejects wrong keys, invalid key records and broken overrides instead of falling back', async () => {
  await assert.rejects(unlock('1700000000000-' + randomBytes(64).toString('base64url'), keys))
  await assert.rejects(unlock(saved, { ...keys, id: 'other' }))
  await assert.rejects(unlock(saved, seal(root, 'keys', bundle, Buffer.alloc(16))))
  for (const value of [
    { ...bundle, id: 'other' },
    { ...bundle, default: pair(randomBytes(48)) },
    { ...bundle, collections: [] },
    { ...bundle, collections: { bookmarks: null } },
    { ...bundle, collections: { bookmarks: ['bad', 'bad'] } },
  ]) {
    await assert.rejects(unlock(saved, seal(root, 'keys', value)))
  }
})

test('decrypt selects collection overrides and default keys, including prototype-like names', async () => {
  const local = await unlock(saved, keys)
  const row = seal(bookmarks, link.id, link)
  assert.deepEqual(await local.decrypt('bookmarks', row), link)
  await assert.rejects(local.decrypt('history', row))
  await assert.rejects(local.decrypt('bookmarks', seal(fallback, link.id, link)))
  const tombstone = { id: 'old', deleted: true }
  const deleted = seal(fallback, 'old', tombstone)
  assert.deepEqual(await local.decrypt('constructor', deleted), tombstone)
  const defaultOnly = await unlock(
    saved,
    seal(root, 'keys', { id: 'keys', default: pair(fallback) }),
  )
  assert.deepEqual(await defaultOnly.decrypt('history', deleted), tombstone)
})

test('encrypted output uses fresh IVs, signs base64 text and decrypts with independent keys', async () => {
  const local = await unlock(saved, keys)
  for (const [collection, key] of [
    ['bookmarks', bookmarks],
    ['custom', fallback],
  ] as const) {
    const value = { ...link, extra: 'ü'.repeat(65000) }
    const first = await local.encrypt(collection, value)
    const second = await local.encrypt(collection, value)
    assert.equal(first.id, link.id)
    const { ciphertext, IV, hmac } = JSON.parse(first.payload)
    assert.notEqual(IV, JSON.parse(second.payload).IV)
    assert.equal(hmac, createHmac('sha256', key.subarray(32)).update(ciphertext).digest('hex'))
    const cipher = createDecipheriv('aes-256-cbc', key.subarray(0, 32), Buffer.from(IV, 'base64'))
    const clear = Buffer.concat([cipher.update(ciphertext, 'base64'), cipher.final()])
    assert.deepEqual(JSON.parse(clear.toString()), value)
    assert.deepEqual(await local.decrypt(collection, { ...second, modified: 1 }), value)
  }
  await assert.rejects(local.encrypt('bookmarks', { id: '' }))
  await assert.rejects(local.encrypt('bookmarks', { ...link, title: 'x'.repeat(200000) }))
})

test('rejects altered envelopes, swapped IDs and invalid authenticated plaintext without leaking it', async () => {
  const local = await unlock(saved, keys)
  const row = seal(bookmarks, link.id, link)
  const envelope = JSON.parse(row.payload)
  const other = JSON.parse(seal(bookmarks, link.id, { ...link, title: 'other' }).payload)
  for (const patch of [
    { ciphertext: other.ciphertext },
    { hmac: other.hmac },
    { IV: Buffer.alloc(15).toString('base64') },
    { IV: envelope.IV + ' ' },
    { hmac: null },
  ]) {
    const payload = JSON.stringify({ ...envelope, ...patch })
    await assert.rejects(local.decrypt('bookmarks', { ...row, payload }))
  }
  await assert.rejects(local.decrypt('bookmarks', { ...row, id: 'swapped' }))
  const invalidUtf8 = Buffer.concat([
    Buffer.from('{"id":"example","x":"'),
    Buffer.from([255]),
    Buffer.from('"}'),
  ])
  for (const bad of [invalidUtf8, Buffer.from('sensitive plaintext'), [link]]) {
    await assert.rejects(local.decrypt('bookmarks', seal(bookmarks, link.id, bad)), {
      message: 'Invalid encrypted Sync record',
    })
  }
})
