import { createHmac } from 'node:crypto'
import { random } from '../../src/core/crypto.ts'
import { now } from '../../src/core/time.ts'

// Construct the client signature independently of the server's Hawk verifier.
export function hawkAuthorization(
  { id, key }: { id: string; key: string | Buffer },
  method: string,
  path: string,
  { host = 'storage.example.org', ts = now(), nonce = random() } = {},
) {
  const normalized = `hawk.1.header\n${ts}\n${nonce}\n${method}\n${path}\n${host}\n443\n\n\n`
  const signature = createHmac('sha256', key).update(normalized).digest('base64')
  return `Hawk id="${id}", ts="${ts}", nonce="${nonce}", mac="${signature}"`
}
