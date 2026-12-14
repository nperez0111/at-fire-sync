import { decode, encode, text } from './keys.js'
import { post } from './form.js'

// One encrypted slot shared by tabs. Never persist the session wrapping key.
const slot = 'at-fire-sync:recovery'
const importKey = (raw, usage) =>
  crypto.subtle.importKey('raw', decode(raw), 'AES-GCM', false, [usage])

export async function remember(value, wrappingKey) {
  try {
    const key = await importKey(wrappingKey, 'encrypt')
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(value))
    localStorage.setItem(slot, JSON.stringify([encode(iv), encode(new Uint8Array(sealed))]))
  } catch {
    // Private browsing or a full store must not interrupt Firefox sign-in.
  }
}

export async function recalled() {
  try {
    const saved = localStorage.getItem(slot)
    if (!saved) return
    const [iv, sealed] = JSON.parse(saved)
    const { wrappingKey } = await post('/session-key', {})
    const key = await importKey(wrappingKey, 'decrypt')
    const raw = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(iv) },
      key,
      decode(sealed),
    )
    return new TextDecoder().decode(raw)
  } catch {
    // Expired or different session: fall back to the normal unlock options.
  }
}
