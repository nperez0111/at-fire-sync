import { expect, test } from 'vitest'
import { deviceAnchor, deviceType, label } from './device-identity.ts'

test('device labels strip controls and truncate by code point', () => {
  expect(label(' \u202eHome\n\t laptop ')).toBe('Home laptop')
  expect(label('📱'.repeat(81))).toBe('📱'.repeat(80))
  expect(label(null)).toBe('')
  expect(deviceType('phone')).toBe('Phone')
  expect(deviceType('unrecognized')).toBe('Unknown')
})

test('device links are stable, opaque and scoped to the account', async () => {
  const anchor = await deviceAnchor('did:example:one', 'private-id')
  expect(anchor).toMatch(/^device-[\w-]{43}$/)
  expect(await deviceAnchor('did:example:one', 'private-id')).toBe(anchor)
  expect(await deviceAnchor('did:example:two', 'private-id')).not.toBe(anchor)
})
