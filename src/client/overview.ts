import type { Device, SettingsData, SyncStatus } from '../../shared/settings.ts'

export type Summary = Pick<SyncStatus, 'collections' | 'bytes' | 'spaceIssue'>

export function needsFirefoxSetup(linked: boolean, { collections, spaceIssue }: Summary) {
  return (
    !linked &&
    collections === undefined &&
    (spaceIssue === 'missing' || spaceIssue === 'uninitialized')
  )
}

export function deviceGroups(devices: Device[]) {
  return {
    confirmed: devices.filter((device) => !device.pending && device.authorized),
    otherDevices: devices.filter((device) => !device.pending && !device.authorized),
    sessions: devices.filter((device) => device.pending),
  }
}

export function overview({ devices, linked, welcome }: SettingsData, status: SyncStatus) {
  const { lastFailure, lastSuccess, error, collections, spaceIssue } = status
  // Diagnostics retain the failure time but clear the error on recovery.
  const failed =
    !!lastFailure && (lastFailure === lastSuccess ? !!error : lastFailure > (lastSuccess ?? 0))
  const authorized = devices.some((device) => device.authorized)
  const connected = linked && authorized && !failed
  const rows = collections && Object.values(collections)
  return {
    failed,
    authorized,
    welcome: connected && welcome,
    waiting:
      connected &&
      !welcome &&
      !spaceIssue &&
      !lastSuccess &&
      !devices.some((device) => device.activity),
    newAccount: needsFirefoxSetup(linked, status),
    ...deviceGroups(devices),
    collections: rows?.length,
    records: rows?.reduce((sum, row) => sum + row.count, 0),
    latest: rows?.reduce((last, row) => Math.max(last, row.modified), 0),
    bytes: rows && (status.bytes ?? rows.reduce((sum, row) => sum + row.bytes, 0)),
  }
}
