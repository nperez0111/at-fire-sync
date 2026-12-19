import assert from 'node:assert/strict'
import { createDecipheriv, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
// @ts-expect-error Browser entrypoint is plain JS.
import { derive } from '../src/client/keys.js'
import { hash } from '../src/core/crypto.ts'
import { readSnapshot } from '../src/space/publish.ts'

// Run after the original server and both Firefox profiles are gone.
const records = new Map<string, unknown>(JSON.parse(readFileSync(process.argv[2], 'utf8')))
const match = /^(\d{13})-([\w-]{86})$/.exec(readFileSync(0, 'utf8'))
assert.ok(match)
const { kid, k } = await derive(match)
const sync = Buffer.from(k, 'base64url')
assert.equal(sync.length, 64)
const { state } = await readSnapshot(async (key) => records.get(key), 'head-' + hash(kid))

function decrypt(payload: string, encryption: Buffer, signing: Buffer) {
  const { IV, ciphertext, hmac } = JSON.parse(payload)
  assert.ok(createHmac('sha256', signing).update(ciphertext).digest('hex') === hmac, 'Bad HMAC')
  const cipher = createDecipheriv('aes-256-cbc', encryption, Buffer.from(IV, 'base64'))
  return JSON.parse(Buffer.concat([cipher.update(ciphertext, 'base64'), cipher.final()]).toString())
}

const wrapped = state.collections[':crypto'].items[':keys'].payload
const keys = decrypt(wrapped, sync.subarray(0, 32), sync.subarray(32))
const pair = keys.collections?.passwords ?? keys.default
const rows = Object.values(state.collections[':passwords'].items)
assert.equal(rows.length, 1)
const login = decrypt(
  rows[0].payload,
  Buffer.from(pair[0], 'base64'),
  Buffer.from(pair[1], 'base64'),
)
assert.ok(login.id === rows[0].id)
assert.ok(login.hostname === 'https://example.org')
assert.ok(login.username === 'at-fire-sync-login' && login.password === 'at-fire-sync-password')
console.log('PASS: offline Firefox login from recovery key and Space JSON only')
