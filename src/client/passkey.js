import { decode, encode, text } from './keys.js'

const random = (size) => crypto.getRandomValues(new Uint8Array(size))
const unavailable = 'This browser or passkey can’t unlock Sync. Use your saved recovery key.'
class PasskeyEncryptionError extends Error {
  constructor() {
    super(
      'Your provider saved a passkey but didn’t provide the encryption feature (PRF) that Sync needs. This passkey isn’t linked. Choose a different provider or use a recovery key.',
    )
  }
}

export async function supported() {
  if (!globalThis.PublicKeyCredential || !navigator.credentials) return false
  const capabilities = await PublicKeyCredential.getClientCapabilities?.().catch(() => null)
  return capabilities?.['extension:prf'] !== false
}

// WebAuthn supplies a device-protected secret, not an account login. AT OAuth
// authenticates the requests. No credential response or PRF output leaves here.
export async function register(did, entries = []) {
  const salt = random(32)
  const credential = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'AT Fire Sync' },
      user: { id: random(32), name: `Firefox · ${did.slice(-8)}`, displayName: 'AT Fire Sync' },
      challenge: random(32),
      excludeCredentials: entries.map(({ envelope }) => ({
        type: 'public-key',
        id: decode(envelope.id),
      })),
      pubKeyCredParams: [-7, -257].map((alg) => ({ type: 'public-key', alg })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      extensions: { prf: { eval: { first: salt } } },
      timeout: 60000,
    },
  })
  if (!credential) throw new DOMException('No credential', 'NotAllowedError')
  // Some providers only report PRF support on the confirmation assertion.
  if (credential.getClientExtensionResults().prf?.enabled === false)
    throw new PasskeyEncryptionError()
  return { id: encode(new Uint8Array(credential.rawId)), salt: encode(salt) }
}

async function keyFor(envelopes, signal) {
  signal?.throwIfAborted()
  const prf =
    envelopes.length === 1
      ? { eval: { first: decode(envelopes[0].salt) } }
      : {
          evalByCredential: Object.fromEntries(
            envelopes.map(({ id, salt }) => [id, { first: decode(salt) }]),
          ),
        }
  const credential = await navigator.credentials.get({
    signal,
    publicKey: {
      challenge: random(32),
      allowCredentials: envelopes.map(({ id }) => ({ type: 'public-key', id: decode(id) })),
      extensions: { prf },
      userVerification: 'required',
      timeout: 60000,
    },
  })
  signal?.throwIfAborted()
  const secret = credential?.getClientExtensionResults().prf?.results?.first
  const envelope = envelopes.find((entry) => entry.id === credential?.id)
  if (!envelope) throw Error(unavailable)
  if (secret?.byteLength !== 32) throw new PasskeyEncryptionError()
  try {
    const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ])
    return { key, envelope }
  } finally {
    new Uint8Array(secret).fill(0)
  }
}

function params(did, { id, salt, iv }) {
  return {
    name: 'AES-GCM',
    iv: decode(iv),
    additionalData: text.encode(
      JSON.stringify(['AT Fire Sync v1', location.origin, did, id, salt]),
    ),
  }
}

export async function wrap(did, registration, recovery) {
  const { key } = await keyFor([registration])
  const envelope = { ...registration, iv: encode(random(12)) }
  const ciphertext = await crypto.subtle.encrypt(params(did, envelope), key, text.encode(recovery))
  return { ...envelope, ciphertext: encode(new Uint8Array(ciphertext)) }
}

/** @param {AbortSignal} [signal] */
export async function unlock(account, signal) {
  const { did, entries, envelope: single } = account
  try {
    const { key, envelope } = await keyFor(
      single ? [single] : entries.map((entry) => entry.envelope),
      signal,
    )
    signal?.throwIfAborted()
    const bytes = await crypto.subtle.decrypt(
      params(did, envelope),
      key,
      decode(envelope.ciphertext),
    )
    try {
      signal?.throwIfAborted()
      const value = new TextDecoder().decode(bytes)
      if (/^\d{13}-[\w-]{86}$/.test(value)) return value
    } finally {
      new Uint8Array(bytes).fill(0)
    }
  } catch (error) {
    signal?.throwIfAborted()
    if (error.name === 'NotAllowedError')
      throw Error('Passkey cancelled or unavailable. Try again or paste your recovery key.')
  }
  throw Error(unavailable)
}
