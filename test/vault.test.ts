import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test, vi } from 'vitest'
import { Vault } from '../src/core/vault.ts'
import { Store } from '../src/core/store.ts'
import { now } from '../src/core/time.ts'

const secret = 'aB'.repeat(32)
const plain = JSON.stringify({ token: 'private 🔑' })
let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vault-'))
  path = join(dir, 'key')
  writeFileSync(path, secret + '\n')
  vi.stubEnv('DB_KEY_FILE', path)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

test('only accepts cleartext when unconfigured, and rejects encrypted rows without a key', () => {
  const vault = new Vault()
  assert.throws(() => vault.open('a', plain), /encrypted/)
  const stored = vault.seal('a', plain)
  vi.stubEnv('DB_KEY_FILE', undefined)
  const disabled = new Vault()
  assert.equal(disabled.seal('a', plain), plain)
  assert.equal(disabled.open('a', plain), plain)
  assert.throws(() => disabled.open('a', stored), /DB_KEY_FILE/)
})

test('encrypted reservations and range deletion roll back together across restart', () => {
  const file = join(dir, 'store.sqlite')
  const db = new Store(file)
  const owner = 'batch:alice:'
  const pending = { expires: now() + 600, updates: { tabs: 'private' } }
  assert.ok(db.reserveBatch(owner + 'first', owner, pending))
  assert.throws(
    () =>
      db.transaction(() => {
        db.deleteRange(owner, owner + '~')
        assert.ok(db.reserveBatch(owner + 'second', owner, pending))
        throw new Error('interrupted')
      }),
    /interrupted/,
  )
  db.db.close()
  const reopened = new Store(file)
  try {
    assert.deepEqual(reopened.get(owner + 'first'), pending)
    assert.deepEqual(reopened.page(owner, owner + '~', 1), { values: [pending], last: true })
    assert.equal(reopened.get(owner + 'second'), undefined)
  } finally {
    reopened.db.close()
  }
})

test('randomizes each write and reads values after restart', () => {
  const vault = new Vault()
  const stored = vault.seal('a', plain)
  assert.ok(!stored.includes('private'))
  assert.notEqual(stored, vault.seal('a', plain))
  const reopened = new Vault()
  assert.equal(reopened.open('a', stored), plain)
  assert.equal(reopened.open('a', vault.seal('a', '')), '')
})

test('rejects row swaps, altered ciphertext, malformed envelopes and another service key', () => {
  const vault = new Vault()
  const stored = vault.seal('a', plain)
  assert.throws(() => vault.open('b', stored))
  const prefix = 'enc:v1:'
  const bytes = Buffer.from(stored.slice(prefix.length), 'base64url')
  for (const index of [0, 12, bytes.length - 1]) {
    const altered = Buffer.from(bytes)
    altered[index] ^= 1
    assert.throws(() => vault.open('a', prefix + altered.toString('base64url')))
  }
  assert.throws(() => vault.open('a', stored + '!'))
  assert.throws(() => vault.open('a', prefix))
  writeFileSync(path, 'cd'.repeat(32))
  const other = new Vault()
  assert.throws(() => other.open('a', stored))
})

test('rejects missing files and invalid keys instead of disabling encryption', () => {
  for (const value of [
    '',
    secret.slice(1),
    secret + '00',
    'z'.repeat(64),
    secret + ' ',
    secret + '\n\n',
  ]) {
    writeFileSync(path, value)
    assert.throws(() => new Vault(), /DB_KEY_FILE/)
  }
  vi.stubEnv('DB_KEY_FILE', join(dir, 'missing'))
  assert.throws(() => new Vault(), /ENOENT/)
})
