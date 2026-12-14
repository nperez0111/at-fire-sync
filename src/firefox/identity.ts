import { hash } from '../core/crypto.ts'

export const syncScope = 'https://identity.mozilla.com/apps/oldsync'
export const desktopClient = '5882386c6d801776'
export const iosClient = '1b1a3e44c54fbb58'

export const androidClient = 'a2270f727f45f648'
export const isNativeClient = (id: unknown) => id === iosClient || id === androidClient

export function profile(did: string) {
  const uid = Buffer.from(hash(did), 'base64url').toString('hex').slice(0, 32)
  return { uid, email: uid + '@at.invalid', verified: true }
}

export const validKey = (kid: string) =>
  typeof kid === 'string' && /^\d{13}-[A-Za-z0-9_-]{22}$/.test(kid)
export const validSecret = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
