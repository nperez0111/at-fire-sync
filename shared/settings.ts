export type Device = {
  id: string
  name?: string
  type?: string
  activity?: number
  authorized?: boolean
  pending?: boolean
}

export const syncErrors = [
  'size',
  'authorization',
  'quota',
  'rate',
  'unavailable',
  'format',
  'unknown',
] as const

export type SyncStatus = {
  lastSuccess?: number
  lastFailure?: number
  error?: (typeof syncErrors)[number]
  bytes?: number
  collections?: Record<string, { count: number; bytes: number; modified: number }>
}

export type SettingsData = {
  welcome: boolean
  devices: Device[]
  name: string
  did: string
  change?: { name: string; disconnected: boolean }
  linked: boolean
  status: SyncStatus
}

export type ResetData = {
  did: string
  csrf: string
  pending: boolean
  confirming: boolean
  erase?: boolean
}
