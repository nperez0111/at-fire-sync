import { expect, test, vi } from 'vitest'
import { wrap, unlock } from './passkey.js'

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
    const other = { ...envelope, id: 'Yg' }
    const account = { did, entries: [{ envelope: other }, { envelope }] }
    // The browser can select the second credential. Testing a specific backup
    // must never fall back to another working credential on the same account.
    expect(await unlock({ ...account, envelope: undefined })).toBe(recovery)
    expect(await unlock({ ...account, envelope })).toBe(recovery)
    await expect(unlock({ ...account, envelope: other })).rejects.toThrow(/saved recovery key/)
    expect(JSON.stringify(envelope)).not.toContain(recovery)
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        publicKey: expect.objectContaining({ userVerification: 'required' }),
      }),
    )
    get.mockRejectedValueOnce(new DOMException('Cancelled', 'NotAllowedError'))
    await expect(unlock({ ...account, envelope: undefined })).rejects.toThrow(/Passkey cancelled/)
    await expect(unlock({ ...account, did: 'did:plc:other', envelope })).rejects.toThrow(
      /saved recovery key/,
    )
    const bytes = Buffer.from(envelope.ciphertext, 'base64url')
    bytes[0] ^= 1
    await expect(
      unlock({ ...account, envelope: { ...envelope, ciphertext: bytes.toString('base64url') } }),
    ).rejects.toThrow(/saved recovery key/)
    location.origin = 'https://other.example.org'
    await expect(unlock({ ...account, envelope })).rejects.toThrow(/saved recovery key/)
    enabled = false
    await expect(wrap(did, registration, recovery)).rejects.toThrow(/PRF.*isn’t linked/)
  } finally {
    vi.unstubAllGlobals()
  }
})
