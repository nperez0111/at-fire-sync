import { createHash, createHmac, randomBytes, hkdfSync } from 'node:crypto'
export const random = () => randomBytes(32).toString('hex')
export const hash = (s: string) => createHash('sha256').update(s).digest('base64url')
export const mac = (key: string | Buffer, s: string) =>
  createHmac('sha256', key).update(s).digest('base64')
export function sessionKeys(token: string) {
  const data = Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(token, 'hex'),
      '',
      'identity.mozilla.com/picl/v1/sessionToken',
      64,
    ),
  )
  return { id: data.subarray(0, 32).toString('hex'), key: data.subarray(32) }
}
