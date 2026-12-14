import { createPrivateKey, sign, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Vault } from '../src/core/vault.ts'

// Run in a private staging directory. Never include a key, row or parser error in logs.
try {
  process.env.DB_KEY_FILE = 'db.key'
  const vault = new Vault()
  const jwk = JSON.parse(readFileSync('oauth.jwk', 'utf8'))
  const key = createPrivateKey({ key: jwk, format: 'jwk' })
  const challenge = Buffer.from('AT Fire Sync restore')
  if (
    jwk.crv !== 'P-256' ||
    jwk.alg !== 'ES256' ||
    !jwk.kid ||
    !verify('sha256', challenge, key, sign('sha256', challenge, key))
  ) {
    throw new Error()
  }
  const db = new DatabaseSync('service.sqlite', { readOnly: true })
  db.exec('PRAGMA trusted_schema=OFF')
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error()
  let count = 0
  for (const { k, v, expires } of db.prepare('SELECT k, v, expires FROM kv').iterate()) {
    if (!Number.isInteger(expires)) throw new Error()
    JSON.parse(vault.open(k, v))
    count++
  }
  db.close()
  if (!count) console.warn('Empty store: cannot confirm database key against existing records')
} catch {
  console.error('Backup validation failed: check SQLite, encrypted records and both keys')
  process.exitCode = 1
}
