import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Outside the JSON grammar used for cleartext Store values.
const prefix = 'enc:v1:'
const nonceSize = 12
const tagSize = 16

export class Vault {
  readonly #secret?: Buffer

  constructor() {
    const path = process.env.DB_KEY_FILE
    if (path === undefined) return
    const hex = readFileSync(path, 'utf8').replace(/\r?\n$/, '')
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
      throw new Error('DB_KEY_FILE must contain exactly 64 hexadecimal digits')
    }
    this.#secret = Buffer.from(hex, 'hex')
  }

  seal(key: string, plain: string): string {
    if (!this.#secret) return plain
    const nonce = randomBytes(nonceSize)
    const cipher = createCipheriv('aes-256-gcm', this.#secret, nonce)
    cipher.setAAD(Buffer.from(key))
    const payload = Buffer.concat([
      nonce,
      cipher.update(plain),
      cipher.final(),
      cipher.getAuthTag(),
    ])
    return prefix + payload.toString('base64url')
  }

  open(key: string, stored: string): string {
    if (!this.#secret) {
      if (stored.startsWith('enc:')) throw new Error('Encrypted value requires DB_KEY_FILE')
      return stored
    }
    if (!stored.startsWith(prefix)) throw new Error('Expected an encrypted v1 value')
    const encoded = stored.slice(prefix.length)
    const payload = Buffer.from(encoded, 'base64url')
    if (payload.length < nonceSize + tagSize || payload.toString('base64url') !== encoded) {
      throw new Error('Malformed encrypted value')
    }
    const decipher = createDecipheriv('aes-256-gcm', this.#secret, payload.subarray(0, nonceSize), {
      authTagLength: tagSize,
    })
    decipher.setAAD(Buffer.from(key))
    decipher.setAuthTag(payload.subarray(-tagSize))
    const ciphertext = payload.subarray(nonceSize, -tagSize)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  }
}
