import { derive, encode, text } from './keys.js'
import { unlock } from './passkey.js'

export type Entry = {
  name: string
  envelope: { id: string; salt: string; iv: string; ciphertext: string }
}
export type Account = { did: string; entries: Entry[] }
export type Change = { cached: boolean; manual: boolean; last: boolean } & (
  | { action: 'Add'; entry?: undefined }
  | { action: 'Rename' | 'Remove'; entry: Entry }
)

export function unlockKey(account: Account, entry?: Entry, signal?: AbortSignal) {
  return unlock({ ...account, envelope: entry?.envelope }, signal)
}

const digest = async (value: string) =>
  encode(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value))))

export async function validateKey(value: string, checksum: string) {
  const match = /^(\d{13})-([\w-]{86})$/.exec(value)
  if (!match)
    throw Error('Paste the full recovery key, including the numbers and dash at the start.')
  const { kid, proof } = await derive(match)
  if ((await digest(`${kid}:${await digest(proof)}`)) !== checksum)
    throw Error(
      'This key doesn’t match. Keep your connected devices signed in while you look for the original key.',
    )
  return { kid, proof }
}

export function message(error: unknown) {
  if (!(error instanceof Error)) return 'Couldn’t complete the request. Try again.'
  if (error.name === 'NotAllowedError') return 'Passkey unavailable or cancelled. Try again.'
  if (error.name === 'InvalidStateError')
    return 'This passkey is already registered. Choose another.'
  if (error instanceof TypeError)
    return 'Couldn’t complete the request. Check your connection and try again.'
  return error.message
}
