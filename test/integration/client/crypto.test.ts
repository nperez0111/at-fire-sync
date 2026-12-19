import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { test } from 'vitest'
import { deriveKeyId, unlock } from '../../../packages/client/crypto.ts'
import { derive } from '../../../src/client/keys.js'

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
