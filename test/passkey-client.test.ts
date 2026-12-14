import { expect, test, vi } from 'vitest'
// @ts-expect-error Browser entrypoint is plain JS.
import { wrap, unlock } from '../src/client/passkey.js'

test('passkey backup requires the same credential, account, origin and intact ciphertext', async () => {
  const did = 'did:plc:test'
  const registration = { id: 'YQ', salt: Buffer.alloc(32, 7).toString('base64url') }
  const recovery = '1700000000000-' + Buffer.alloc(64, 17).toString('base64url')
  const location = { origin: 'https://sync.example.org' }
  let enabled = true
  const get = vi.fn(async () => ({
    id: registration.id,
    getClientExtensionResults: () =>
      enabled ? { prf: { results: { first: new Uint8Array(32).fill(9).buffer } } } : {},
  }))
  vi.stubGlobal('navigator', { credentials: { get } })
  vi.stubGlobal('location', location)
  try {
    const envelope = await wrap(did, registration, recovery)
    expect(await unlock({ did, envelope })).toBe(recovery)
    expect(JSON.stringify(envelope)).not.toContain(recovery)
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        publicKey: expect.objectContaining({ userVerification: 'required' }),
      }),
    )
    await expect(unlock({ did: 'did:plc:other', envelope })).rejects.toThrow()
    await expect(unlock({ did, envelope: { ...envelope, id: 'Yg' } })).rejects.toThrow()
    const bytes = Buffer.from(envelope.ciphertext, 'base64url')
    bytes[0] ^= 1
    await expect(
      unlock({ did, envelope: { ...envelope, ciphertext: bytes.toString('base64url') } }),
    ).rejects.toThrow()
    location.origin = 'https://other.example.org'
    await expect(unlock({ did, envelope })).rejects.toThrow()
    enabled = false
    await expect(wrap(did, registration, recovery)).rejects.toThrow(/saved recovery key/)
  } finally {
    vi.unstubAllGlobals()
  }
})
