import { text } from '../keys.js'

export type Sealed = {
  iv: Uint8Array<ArrayBuffer>
  ciphertext: ArrayBuffer
}

export function deviceKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function seal(key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = text.encode(value)
  try {
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      bytes,
    )
    return { iv, ciphertext }
  } finally {
    bytes.fill(0)
  }
}

export async function decrypt(
  key: CryptoKey,
  additionalData: Uint8Array<ArrayBuffer>,
  entry: Sealed,
) {
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: entry.iv, additionalData },
    key,
    entry.ciphertext,
  )
  try {
    return new TextDecoder().decode(bytes)
  } finally {
    new Uint8Array(bytes).fill(0)
  }
}
