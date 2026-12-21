import { CompactEncrypt, importJWK } from 'jose'
export const encode = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
export const decode = (s) =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
export const scope = 'https://identity.mozilla.com/apps/oldsync'
export const text = new TextEncoder()
export async function bindingProof(k) {
  return encode(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', text.encode('AT Firefox binding v1:' + k)),
    ),
  )
}
export async function derive(match) {
  const k = match[2]
  const proof = await bindingProof(k)
  const fingerprint = new Uint8Array(await crypto.subtle.digest('SHA-256', decode(k))).slice(0, 16)
  const kid = match[1] + '-' + encode(fingerprint)
  return { proof, kid, k }
}
export async function encrypt(flow, kid, k) {
  const pub = await importJWK(
    JSON.parse(new TextDecoder().decode(decode(flow.keys_jwk))),
    'ECDH-ES',
  )
  return new CompactEncrypt(text.encode(JSON.stringify({ [scope]: { scope, kid, kty: 'oct', k } })))
    .setProtectedHeader({ alg: 'ECDH-ES', enc: 'A256GCM' })
    .encrypt(pub)
}
