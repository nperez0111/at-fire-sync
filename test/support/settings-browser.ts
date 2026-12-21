import type { SettingsData } from '../../shared/settings'

export const historyTotals = { modified: 1, count: 18, bytes: 1572864 }

export function settingsAccount(overrides: Partial<SettingsData>): SettingsData {
  return {
    did: 'did:plc:test',
    binding: 'test-binding',
    name: 'test.example',
    welcome: false,
    linked: false,
    status: {},
    devices: [],
    ...overrides,
  }
}
