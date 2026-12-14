import { decode, encode, text } from './keys.js'
import { post } from './form.js'

// One encrypted slot shared by tabs. Never persist the session wrapping key.
const slot = 'at-fire-sync:recovery'
const importKey = (raw, usage) =>
  crypto.subtle.importKey('raw', decode(raw), 'AES-GCM', false, [usage])

async function store(name, value, wrappingKey) {
  const key = await importKey(wrappingKey, 'encrypt')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(value))
  localStorage.setItem(name, JSON.stringify([encode(iv), encode(new Uint8Array(sealed))]))
}

async function open(saved, wrappingKey) {
  const [iv, sealed] = JSON.parse(saved)
  const key = await importKey(wrappingKey, 'decrypt')
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv) }, key, decode(sealed))
  return new TextDecoder().decode(raw)
}

const draft = 'at-fire-sync:draft'
export async function setupKey(wrappingKey, generate) {
  async function load() {
    const saved = localStorage.getItem(draft)
    if (saved) {
      try {
        return {
          value: await open(saved, wrappingKey),
          note: 'Your previous setup key is still valid. Check your saved copy below.',
        }
      } catch {
        // Different session, expired key or invalid ciphertext. Warn before continuing.
      }
    }
    const value = generate()
    await store(draft, value, wrappingKey)
    return {
      value,
      note: saved
        ? 'The previous setup key is unavailable. Save this new key before connecting.'
        : '',
    }
  }
  try {
    return await (navigator.locks ? navigator.locks.request(draft, load) : load())
  } catch {
    return {
      value: generate(),
      note: 'This browser can’t keep your setup key through a reload. Save this key and finish in this tab.',
    }
  }
}

export async function remember(value, wrappingKey) {
  try {
    localStorage.removeItem(draft)
    await store(slot, value, wrappingKey)
  } catch {
    // Private browsing or a full store must not interrupt Firefox sign-in.
  }
}

export async function recalled() {
  try {
    const saved = localStorage.getItem(slot)
    if (!saved) return
    const { wrappingKey } = await post('/session-key', {})
    return await open(saved, wrappingKey)
  } catch {
    // Expired or different session: fall back to the normal unlock options.
  }
}
