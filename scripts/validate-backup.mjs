import { createPrivateKey, sign, verify } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { keys } from '../src/core/keys.ts'
import { Vault } from '../src/core/vault.ts'

// Run in a private staging directory. Never include a key, row or parser error in logs.
try {
  if (!process.env.DB_ENCRYPTION_KEY) throw new Error()
  const vault = new Vault()
  const db = new DatabaseSync('service.sqlite', { readOnly: true })
  db.exec('PRAGMA trusted_schema=OFF')
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error()
  let jwk
  for (const { k, v, expires } of db.prepare('SELECT k, v, expires FROM kv').iterate()) {
    if (!Number.isInteger(expires)) throw new Error()
    const value = JSON.parse(vault.open(k, v))
    if (k === keys.oauthSigningKey && expires === Number.MAX_SAFE_INTEGER) jwk = value
  }
  db.close()
  if (
    !jwk ||
    jwk.kid !== 'sync-1' ||
    jwk.key_ops?.length !== 1 ||
    jwk.key_ops[0] !== 'sign' ||
    jwk.alg !== 'ES256' ||
    jwk.crv !== 'P-256'
  )
    throw new Error()
  const key = createPrivateKey({ key: jwk, format: 'jwk' })
  const challenge = Buffer.from('AT Fire Sync restore')
  if (!verify('sha256', challenge, key, sign('sha256', challenge, key))) {
    throw new Error()
  }
} catch {
  console.error(
    'Backup validation failed: check DB_ENCRYPTION_KEY, SQLite and the stored OAuth key',
  )
  process.exitCode = 1
}
