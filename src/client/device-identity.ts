import { encode, text } from './keys.js'

export function label(value: unknown) {
  if (typeof value !== 'string') return ''
  const clean = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
  return Array.from(clean).slice(0, 80).join('')
}

const types = new Map([
  ['desktop', 'Desktop'],
  ['mobile', 'Mobile'],
  ['phone', 'Phone'],
  ['tablet', 'Tablet'],
])

export function deviceType(value: unknown) {
  return (typeof value === 'string' && types.get(value)) || 'Unknown'
}

// Keep device names, raw record IDs and DIDs out of links.
export async function deviceAnchor(did: string, id: string) {
  const identity = text.encode(JSON.stringify([did, 'clients', id]))
  const hash = await crypto.subtle.digest('SHA-256', identity)
  return `device-${encode(new Uint8Array(hash))}`
}
