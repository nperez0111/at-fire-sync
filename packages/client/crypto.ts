import type { LocalCrypto, StoredRecord } from './types.js'

const utf8 = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const maxPayload = 262144

// AES-CBC always adds padding, including a full block for aligned input.
// The envelope contains a base64 IV, base64 ciphertext and hex HMAC.
const envelopeBytes = JSON.stringify({ IV: '', ciphertext: '', hmac: '' }).length + 24 + 64
export function fitsEncryptedPayload(value: unknown) {
  const length = utf8.encode(JSON.stringify(value)).length
  const padded = (Math.floor(length / 16) + 1) * 16
  return envelopeBytes + 4 * Math.ceil(padded / 3) <= maxPayload
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid Sync data')
}

function object(value: unknown): asserts value is Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value))
}

function recordId(id: unknown): asserts id is string {
  check(typeof id === 'string' && /^[ -~]{1,64}$/.test(id))
}

function collectionName(name: string) {
  check(typeof name === 'string' && /^[\w.-]{1,32}$/.test(name))
}

function base64(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

function decode(text: unknown) {
  check(typeof text === 'string')
  const binary = atob(text)
  // atob also accepts whitespace, missing padding and noncanonical trailing bits.
  check(btoa(binary) === text)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function recovery(value: string) {
  check(typeof value === 'string' && /^\d{13}-[\w-]{86}$/.test(value))
  return decode(value.slice(14).replaceAll('-', '+').replaceAll('_', '/') + '==')
}

async function fingerprintId(prefix: string, raw: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', raw)
  const fingerprint = base64(new Uint8Array(digest, 0, 16))
  return prefix + fingerprint.slice(0, -2).replaceAll('+', '-').replaceAll('/', '_')
}

export async function deriveKeyId(recoveryKey: string): Promise<string> {
  const raw = recovery(recoveryKey)
  try {
    return await fingerprintId(recoveryKey.slice(0, 14), raw)
  } finally {
    raw.fill(0)
  }
}

type Pair = { aes: CryptoKey; hmac: CryptoKey }

async function importPair(encryption: Uint8Array<ArrayBuffer>, signing: Uint8Array<ArrayBuffer>) {
  check(encryption.length === 32 && signing.length === 32)
  const [aes, hmac] = await Promise.all([
    crypto.subtle.importKey('raw', encryption, 'AES-CBC', false, ['encrypt', 'decrypt']),
    crypto.subtle.importKey('raw', signing, { name: 'HMAC', hash: 'SHA-256' }, false, [
      'sign',
      'verify',
    ]),
  ])
  return { aes, hmac }
}

function collectionPair(value: unknown) {
  check(Array.isArray(value) && value.length === 2)
  return importPair(decode(value[0]), decode(value[1]))
}

async function open(
  pair: Pair,
  { id, payload }: StoredRecord,
  wrapping = false,
  parse: (text: string) => unknown = JSON.parse,
) {
  try {
    recordId(id)
    check(typeof payload === 'string' && payload.length <= maxPayload)
    const envelope: unknown = JSON.parse(payload)
    object(envelope)
    const { IV, ciphertext, hmac } = envelope
    const iv = decode(IV)
    check(iv.length === 16 && (!wrapping || iv.some((byte) => byte !== 0)))
    check(typeof ciphertext === 'string' && typeof hmac === 'string' && /^[a-f0-9]{64}$/.test(hmac))
    const signature = Uint8Array.from(hmac.match(/../g)!, (byte) => parseInt(byte, 16))
    // Sync signs the exact base64 ciphertext, not the IV or the outer metadata.
    check(await crypto.subtle.verify('HMAC', pair.hmac, signature, utf8.encode(ciphertext)))
    const bytes = decode(ciphertext)
    check(bytes.length > 0 && bytes.length % 16 === 0)
    const clear = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, pair.aes, bytes)
    const value = parse(decoder.decode(clear))
    object(value)
    check(value.id === id)
    return value
  } catch {
    // JSON parser diagnostics can include plaintext, including key material.
    throw new Error('Invalid encrypted Sync record')
  }
}

export async function unlock(recoveryKey: string, keys: StoredRecord): Promise<LocalCrypto> {
  const { openKeys } = await importRecoveryKey(recoveryKey)
  return openKeys(keys)
}

// Keep only non-extractable CryptoKeys between snapshot refreshes.
export async function importRecoveryKey(recoveryKey: string) {
  const raw = recovery(recoveryKey)
  try {
    const [root, keyId] = await Promise.all([
      importPair(raw.subarray(0, 32), raw.subarray(32)),
      fingerprintId(recoveryKey.slice(0, 14), raw),
    ])
    return {
      keyId,
      openKeys: openBundle.bind(null, root),
      decryptCrypto: (record: StoredRecord) => open(root, record, true),
    }
  } finally {
    raw.fill(0)
  }
}

async function openBundle(root: Pair, keys: StoredRecord): Promise<LocalCrypto> {
  check(keys.id === 'keys')
  const bundle = await open(root, keys, true)
  const fallback = await collectionPair(bundle.default)
  const overrides = new Map<string, Pair>()
  if (bundle.collections !== undefined) {
    object(bundle.collections)
    for (const [name, value] of Object.entries(bundle.collections)) {
      collectionName(name)
      overrides.set(name, await collectionPair(value))
    }
  }

  function select(name: string) {
    collectionName(name)
    return overrides.get(name) ?? fallback
  }

  return {
    async decrypt(collection, record, parse) {
      return open(select(collection), record, false, parse)
    },
    async encrypt(collection, value) {
      const pair = select(collection)
      object(value)
      const { id } = value
      recordId(id)
      const json = JSON.stringify(value)
      check(JSON.parse(json)?.id === id)
      const clear = utf8.encode(json)
      check(clear.length <= maxPayload)
      const iv = crypto.getRandomValues(new Uint8Array(16))
      const bytes = await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, pair.aes, clear)
      const ciphertext = base64(new Uint8Array(bytes))
      const signature = await crypto.subtle.sign('HMAC', pair.hmac, utf8.encode(ciphertext))
      const hmac = Array.from(new Uint8Array(signature), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
      const payload = JSON.stringify({ IV: base64(iv), ciphertext, hmac })
      check(payload.length <= maxPayload)
      return { id, payload }
    },
  }
}
